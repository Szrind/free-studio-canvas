import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { loadConfig } from "../config.js";
import { STUDIO_MCP_TOOLS } from "./tools.js";

/**
 * stdio MCP 薄代理（直連主服務 Streamable HTTP `/mcp` 端點）
 * 所有 26 支工具的輸入驗證、未知參數檢查與輸出序列化 100% 委派給主服務 `server/src/mcp/tools.ts`，
 * 確保 stdio 與 HTTP MCP 永遠共享同一套契約、樂觀鎖與 SSE 推播通道，零重複與零漂移。
 */
const config = loadConfig();
const rawConnectHost =
  config.bindHost === "0.0.0.0" || config.bindHost === "::" ? "127.0.0.1" : config.bindHost;
const connectHost =
  rawConnectHost.includes(":") && !rawConnectHost.startsWith("[")
    ? `[${rawConnectHost}]`
    : rawConnectHost;
const BASE_URL = (
  process.env.STUDIO_BASE_URL || `http://${connectHost}:${config.port}`
).replace(/\/+$/, "");
const MCP_URL = `${BASE_URL}/mcp`;

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: {
    content: Array<{ type: "text"; text: string }>;
    isError?: boolean;
  };
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

let sessionId: string | null = null;
let initPromise: Promise<string> | null = null;
let nextRpcId = 1;

function buildHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    ...extra,
  };
  if (config.authToken) {
    headers["Authorization"] = `Bearer ${config.authToken}`;
  }
  return headers;
}

function makeErrorResult(code: string, message: string, details?: Record<string, unknown>) {
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          {
            error: {
              code,
              message,
              ...(details ? { details } : {}),
            },
          },
          null,
          2
        ),
      },
    ],
  };
}

function parseMcpHttpBody(text: string): JsonRpcResponse {
  const trimmed = text.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith("{")) {
    try {
      return JSON.parse(trimmed) as JsonRpcResponse;
    } catch {
      return {};
    }
  }
  const dataLines = trimmed
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .filter(Boolean);
  for (let i = dataLines.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(dataLines[i]) as JsonRpcResponse;
      if (parsed && typeof parsed === "object" && ("result" in parsed || "error" in parsed)) {
        return parsed;
      }
    } catch {
      // skip non-JSON SSE event
    }
  }
  return {};
}

class UpstreamHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly rawBody: string
  ) {
    super(`HTTP ${status}`);
  }
}

async function ensureSession(): Promise<string> {
  if (sessionId) return sessionId;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const res = await fetch(MCP_URL, {
      method: "POST",
      headers: buildHeaders(),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: nextRpcId++,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "studio-canvas-mcp-stdio", version: "0.1.2" },
        },
      }),
    });
    const bodyText = await res.text();
    if (!res.ok) {
      throw new UpstreamHttpError(res.status, bodyText);
    }
    const sid = res.headers.get("mcp-session-id") || "";
    if (sid) {
      // Send standard MCP initialized notification (best-effort)
      await fetch(MCP_URL, {
        method: "POST",
        headers: buildHeaders({ "mcp-session-id": sid }),
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/initialized",
        }),
      })
        .then((r) => r.text())
        .catch(() => {});
    }
    sessionId = sid;
    return sid;
  })();

  try {
    return await initPromise;
  } finally {
    initPromise = null;
  }
}

async function forwardToolCall(
  name: string,
  args: Record<string, unknown>,
  allowReinit = true
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  let sid: string;
  try {
    sid = await ensureSession();
  } catch (err) {
    if (err instanceof UpstreamHttpError) {
      try {
        const parsed = JSON.parse(err.rawBody) as { error?: unknown };
        if (parsed && typeof parsed === "object" && "error" in parsed) {
          return {
            isError: true,
            content: [{ type: "text", text: err.rawBody }],
          };
        }
      } catch {
        // fall through
      }
      return makeErrorResult(
        err.status === 401 ? "UNAUTHORIZED" : "UPSTREAM_HTTP_ERROR",
        `主服務 ${MCP_URL} 初始化失敗（HTTP ${err.status}）：${err.rawBody || "無內容"}`
      );
    }
    return makeErrorResult(
      "DAEMON_UNREACHABLE",
      `無法連線至主服務 ${BASE_URL}（請確認 Free Studio Canvas 主服務已啟動）：${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  let res: Response;
  try {
    res = await fetch(MCP_URL, {
      method: "POST",
      headers: buildHeaders(sid ? { "mcp-session-id": sid } : undefined),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: nextRpcId++,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
  } catch (err) {
    sessionId = null;
    return makeErrorResult(
      "DAEMON_UNREACHABLE",
      `無法連線至主服務 ${BASE_URL}（請確認 Free Studio Canvas 主服務已啟動）：${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  // Auto-recover transparently if main daemon restarted and expired our session
  if (res.status === 400 && allowReinit && sid) {
    await res.text().catch(() => {});
    if (sessionId === sid) {
      sessionId = null;
    }
    return forwardToolCall(name, args, false);
  }

  const text = await res.text();
  if (!res.ok) {
    try {
      const parsed = JSON.parse(text) as { error?: unknown };
      if (parsed && typeof parsed === "object" && "error" in parsed) {
        return {
          isError: true,
          content: [{ type: "text", text }],
        };
      }
    } catch {
      // fall through
    }
    return makeErrorResult(
      res.status === 401 ? "UNAUTHORIZED" : "UPSTREAM_HTTP_ERROR",
      `主服務 ${MCP_URL} 回傳 HTTP ${res.status}：${text || "無內容"}`
    );
  }

  const rpc = parseMcpHttpBody(text);
  if (rpc.error) {
    return makeErrorResult("MCP_RPC_ERROR", rpc.error.message, {
      rpcCode: rpc.error.code,
    });
  }
  if (rpc.result && Array.isArray(rpc.result.content)) {
    return rpc.result;
  }
  return makeErrorResult("INTERNAL_ERROR", `主服務 ${MCP_URL} 回傳了非預期的 MCP 回應格式`);
}

let closePromise: Promise<void> | null = null;

function closeUpstreamSession(): Promise<void> {
  if (closePromise) return closePromise;
  const sid = sessionId;
  sessionId = null;
  if (!sid) return Promise.resolve();
  closePromise = (async () => {
    try {
      const headers: Record<string, string> = { "mcp-session-id": sid };
      if (config.authToken) {
        headers["Authorization"] = `Bearer ${config.authToken}`;
      }
      await fetch(MCP_URL, {
        method: "DELETE",
        headers,
        signal: AbortSignal.timeout(1500),
      });
    } catch {
      // best-effort cleanup
    } finally {
      closePromise = null;
    }
  })();
  return closePromise;
}

const server = new Server(
  { name: "studio-canvas-mcp-stdio", version: "0.1.2" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: STUDIO_MCP_TOOLS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name;
  const rawArg = request.params.arguments;
  if (
    rawArg !== undefined &&
    (typeof rawArg !== "object" || rawArg === null || Array.isArray(rawArg))
  ) {
    return makeErrorResult("VALIDATION_ERROR", `工具 ${name} 的 arguments 必須為 JSON 物件`);
  }
  return forwardToolCall(name, (rawArg ?? {}) as Record<string, unknown>);
});

const transport = new StdioServerTransport();
transport.onclose = () => {
  void closeUpstreamSession();
};
process.once("SIGINT", () => {
  void closeUpstreamSession().finally(() => process.exit(0));
});
process.once("SIGTERM", () => {
  void closeUpstreamSession().finally(() => process.exit(0));
});

await server.connect(transport);
