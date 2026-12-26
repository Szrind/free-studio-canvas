import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { createStudioMcpServer, type McpServerDeps } from "./tools.js";
import { sanitizeClientErrorMessage } from "../core/errorSanitize.js";

interface McpSessionEntry {
  server: Server;
  transport: StreamableHTTPServerTransport;
}

/**
 * 掛載 Streamable HTTP MCP 端點至 `/mcp`（支援多客戶端並發 session，例如 Claude Code / Cursor / Hermes 同時連線）
 */
export async function registerMcpHttpEndpoint(
  app: FastifyInstance,
  deps: McpServerDeps
): Promise<void> {
  const sessions = new Map<string, McpSessionEntry>();

  app.all("/mcp", async (req, reply) => {
    const rawSessionId = req.headers["mcp-session-id"];
    const sessionId = Array.isArray(rawSessionId) ? rawSessionId[0] : rawSessionId;

    reply.hijack();
    const rawReq = req.raw;
    const rawRes = reply.raw;

    try {
      if (sessionId && sessions.has(sessionId)) {
        const entry = sessions.get(sessionId)!;
        await entry.transport.handleRequest(rawReq, rawRes, req.body);
        return;
      }

      if (req.method === "POST" && !sessionId && isInitializeRequest(req.body)) {
        const mcpServer = createStudioMcpServer(deps);
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (sid) => {
            sessions.set(sid, { server: mcpServer, transport });
          },
        });

        transport.onclose = () => {
          if (transport.sessionId) {
            sessions.delete(transport.sessionId);
          }
          void mcpServer.close().catch(() => {});
        };

        await mcpServer.connect(transport);
        await transport.handleRequest(rawReq, rawRes, req.body);
        return;
      }

      if (req.method === "POST" && !sessionId) {
        const mcpServer = createStudioMcpServer(deps);
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });
        rawRes.on("close", () => {
          void transport.close().catch(() => {});
          void mcpServer.close().catch(() => {});
        });
        await mcpServer.connect(transport);
        await transport.handleRequest(rawReq, rawRes, req.body);
        return;
      }

      rawRes.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      rawRes.end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message: "無效或已過期的 mcp-session-id，請重新初始化 MCP 連線。",
          },
          id: null,
        })
      );
    } catch (err) {
      app.log.error({ err, reqId: req.id }, "unhandled mcp error");
      if (!rawRes.headersSent) {
        rawRes.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        rawRes.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: {
              code: -32603,
              message: sanitizeClientErrorMessage(err, [deps.store.config.dataDir]),
              data: { requestId: String(req.id) },
            },
            id: null,
          })
        );
      }
    }
  });
}
