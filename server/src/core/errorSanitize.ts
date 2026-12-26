import os from "node:os";

const MAX_CLIENT_ERROR_LEN = 300;
const SERVER_ERROR_FALLBACK = "伺服器內部錯誤（詳見伺服器日誌）";

/**
 * 對用戶端錯誤訊息進行降噪脫敏：
 * - 先遮蔽 URL Basic Auth 帳密、Telegram Bot Token 路徑、Bearer 憑證與敏感查詢參數
 * - 移除本機絕對路徑（Windows 正／反斜線、UNC、Unix 系統／家目錄、相對遍歷與自訂 cwd/home/dataDir）
 * - 截斷過長子行程輸出，完整堆疊與細節僅保留於伺服器日誌（搭配 requestId 對照）
 */
export function sanitizeClientErrorMessage(
  err: unknown,
  extraPaths: string[] = []
): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
      ? err
      : "";
  if (!raw) return SERVER_ERROR_FALLBACK;

  let msg = raw
    // Redact URL Basic Auth credentials (e.g. http://user:pass@proxy:8080)
    .replace(/(https?:\/\/)[^\s/@"'`<>]+@(?=[^\s"'`<>]+)/gi, "$1<redacted>@")
    // Redact Telegram Bot API path token (/bot123456:ABC.../)
    .replace(/\/bot\d+:[A-Za-z0-9_-]{20,}(?=[/?#\s"'`<>),;]|$)/g, "/bot<redacted>")
    // Redact sensitive query params including compound keys (refresh_token, client_secret, api_key, etc.)
    .replace(
      /([?&][A-Za-z0-9_.-]*(?:token|secret|key|password|passwd|auth)[A-Za-z0-9_.-]*=)[^&\s"'`<>]+/gi,
      "$1<redacted>"
    )
    // Redact Bearer tokens if echoed in upstream errors
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1<redacted>")
    // Windows drive paths (both backslash and forward-slash forms, excluding URL schemes like http:// or https://)
    .replace(/(?<![A-Za-z0-9_+.-])[A-Za-z]:(?:\\|\/(?!\/))[^\s"'`]+/g, "<path>")
    // UNC network paths (\\server\share\...)
    .replace(/\\\\[A-Za-z0-9._-]+\\[^\s"'`]+/g, "<path>")
    // Unix absolute paths including /proc and /app (run BEFORE root prefix substitution so subpaths don't leak)
    .replace(
      /\/(?:root|home|tmp|var|opt|usr|etc|srv|mnt|data|Users|proc|app)\/[^\s"'`]+/g,
      "<path>"
    )
    // Relative traversal paths (e.g. ../../.env or ..\..\secret)
    .replace(/(?:\.\.[\\/])+[^\s"'`]+/g, "<path>");

  // Fallback replacement for custom DATA_DIR / cwd / homedir mounted under uncommon top-level roots
  const roots = Array.from(
    new Set([process.cwd(), os.homedir(), ...extraPaths].filter(Boolean))
  ).sort((a, b) => b.length - a.length);
  for (const root of roots) {
    if (root.length > 1) {
      const escaped = root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      msg = msg.replace(new RegExp(`${escaped}(?:[\\\\/][^\\s"'\`]+)?`, "g"), "<path>");
    }
  }

  msg = msg.replace(/\s+/g, " ").trim();
  if (!msg) return SERVER_ERROR_FALLBACK;
  if (msg.length > MAX_CLIENT_ERROR_LEN) {
    msg = msg.slice(0, MAX_CLIENT_ERROR_LEN) + "…";
  }
  return msg;
}
