/**
 * 前端靜態媒體與縮圖網址嚴格過濾工具（零外部依賴，維持嚴格 DAG）
 * - 僅允許安全同源專案媒體（`/api/projects/<projectId>/media/...`）、
 *   Renoise 免費縮圖快取代理（`/api/renoise/material-thumb/material:<1..19位正整數>`），
 *   或無帳密之標準 `http(s)://` 網址。
 * - 嚴格阻擋 `javascript:`、`data:`、`vbscript:`、`//evil`、編碼穿越（`%2e`/`%2f`/`%5c`/`%00`）與非媒體同源 API。
 */

export const RENOISE_MATERIAL_REF_RE = /^(?:material:)?([1-9]\d{0,18})$/;

const RENOISE_MATERIAL_THUMB_PREFIX = "/api/renoise/material-thumb/";
const GENERIC_PROJECT_MEDIA_PREFIX_RE = /^\/api\/projects\/[^/?#]+\/media\/.+/;
const ENCODED_TRAVERSAL_OR_CONTROL_RE = /%(?:2e|2f|5c|00)/i;
const FORBIDDEN_CHARS_RE = /[\x00-\x1f\x7f<>'"\\]/;

function safeDecodePath(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

export function buildRenoiseMaterialThumbUrl(
  raw?: string | null
): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  const match = trimmed.match(RENOISE_MATERIAL_REF_RE);
  if (!match) return undefined;
  return `${RENOISE_MATERIAL_THUMB_PREFIX}${encodeURIComponent(
    `material:${match[1]}`
  )}`;
}

export function sanitizeSafeMediaUrl(
  raw?: string | null,
  expectedProjectId?: string | null
): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024) return undefined;
  if (FORBIDDEN_CHARS_RE.test(trimmed)) return undefined;
  if (ENCODED_TRAVERSAL_OR_CONTROL_RE.test(trimmed)) return undefined;

  if (trimmed.startsWith("/")) {
    if (
      trimmed.startsWith("//") ||
      trimmed.includes("..") ||
      /[?#]/.test(trimmed)
    ) {
      return undefined;
    }

    if (trimmed.startsWith(RENOISE_MATERIAL_THUMB_PREFIX)) {
      const rest = trimmed.slice(RENOISE_MATERIAL_THUMB_PREFIX.length);
      if (!rest || rest.includes("/")) return undefined;
      const decodedRef = safeDecodePath(rest);
      if (
        !decodedRef ||
        decodedRef.includes("/") ||
        decodedRef.includes("\\")
      ) {
        return undefined;
      }
      return buildRenoiseMaterialThumbUrl(decodedRef);
    }

    if (expectedProjectId) {
      const prefix = `/api/projects/${encodeURIComponent(expectedProjectId)}/media/`;
      if (!trimmed.startsWith(prefix) || trimmed.length <= prefix.length) {
        return undefined;
      }
    } else if (!GENERIC_PROJECT_MEDIA_PREFIX_RE.test(trimmed)) {
      return undefined;
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmed, "http://local.invalid");
    } catch {
      return undefined;
    }
    if (parsed.origin !== "http://local.invalid") return undefined;
    const decodedPath = safeDecodePath(parsed.pathname);
    if (
      !decodedPath ||
      decodedPath.includes("..") ||
      /[\x00-\x1f\x7f\\]/.test(decodedPath)
    ) {
      return undefined;
    }
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return undefined;
  }
  if (!parsed.hostname || parsed.username || parsed.password) {
    return undefined;
  }
  const decodedPath = safeDecodePath(parsed.pathname);
  if (
    !decodedPath ||
    decodedPath.includes("..") ||
    /[\x00-\x1f\x7f\\]/.test(decodedPath)
  ) {
    return undefined;
  }
  return parsed.toString();
}
