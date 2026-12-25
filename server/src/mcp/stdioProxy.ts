import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { loadConfig } from "../config.js";
import { STUDIO_MCP_TOOLS } from "./tools.js";

/**
 * stdio MCP 薄代理（嚴守單一寫入權威原則）
 * 所有讀寫操作一律透過本地 HTTP 轉發給常駐的 127.0.0.1:41730 主服務，
 * 確保與 Web UI / Streamable HTTP MCP 共享同一個樂觀鎖與 SSE 推播通道。
 */
const config = loadConfig();
const connectHost =
  config.bindHost === "0.0.0.0" || config.bindHost === "::" ? "127.0.0.1" : config.bindHost;
const BASE_URL = (
  process.env.STUDIO_BASE_URL || `http://${connectHost}:${config.port}`
).replace(/\/+$/, "");

async function apiCall(method: string, routePath: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (config.authToken) {
    headers["Authorization"] = `Bearer ${config.authToken}`;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${routePath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            error: {
              code: "DAEMON_UNREACHABLE",
              message: `無法連線至主服務 ${BASE_URL}（請確認 studio-canvas 服務已啟動）：${(err as Error).message}`,
            },
          }),
        },
      ],
    };
  }

  const text = await res.text();
  return {
    isError: !res.ok && res.status !== 202,
    content: [{ type: "text" as const, text }],
  };
}

const server = new Server(
  { name: "studio-canvas-mcp-stdio", version: "0.1.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: STUDIO_MCP_TOOLS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name;
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;
  const pid = encodeURIComponent(String(args.projectId ?? ""));

  switch (name) {
    case "list_projects":
      return apiCall("GET", "/api/projects");
    case "create_project":
      return apiCall("POST", "/api/projects", {
        name: args.name,
        projectId: args.projectId,
        settings: {
          ...(args.defaultAspectRatio ? { defaultAspectRatio: args.defaultAspectRatio } : {}),
          ...(args.requireApprovalForPaidRuns !== undefined
            ? { requireApprovalForPaidRuns: args.requireApprovalForPaidRuns }
            : {}),
        },
      });
    case "get_project_state":
      return apiCall("GET", `/api/projects/${pid}/state`);
    case "get_canvas":
      return apiCall(
        "GET",
        `/api/projects/${pid}/canvas${args.summaryOnly ? "?summaryOnly=true" : ""}`
      );
    case "upsert_nodes":
      return apiCall("PATCH", `/api/projects/${pid}/canvas`, {
        expectedRevision: args.expectedRevision,
        updatedBy: args.updatedBy || "stdio-mcp",
        upsertNodes: args.nodes ?? [],
        deleteNodeIds: args.deleteNodeIds,
      });
    case "connect_edges":
      return apiCall("PATCH", `/api/projects/${pid}/canvas`, {
        expectedRevision: args.expectedRevision,
        updatedBy: args.updatedBy || "stdio-mcp",
        upsertEdges: args.edges ?? [],
        deleteEdgeIds: args.deleteEdgeIds,
      });
    case "import_asset": {
      const { projectId: _p, ...rest } = args;
      return apiCall("POST", `/api/projects/${pid}/assets/import-path`, {
        ...rest,
        addToCanvas: rest.addToCanvas ?? true,
        updatedBy: rest.updatedBy || "stdio-mcp",
      });
    }
    case "analyze_reference_video": {
      const { projectId: _p, ...rest } = args;
      return apiCall("POST", `/api/projects/${pid}/replication/analyze`, rest);
    }
    case "build_canvas_from_analysis": {
      const { projectId: _p, analysisId, ...rest } = args;
      return apiCall(
        "POST",
        `/api/projects/${pid}/replication/${encodeURIComponent(String(analysisId ?? ""))}/to-canvas`,
        { ...rest, updatedBy: rest.updatedBy || "stdio-mcp" }
      );
    }
    case "quote_generation":
      return apiCall(
        "POST",
        `/api/projects/${pid}/nodes/${encodeURIComponent(String(args.nodeId ?? ""))}/quote`
      );
    case "run_node":
      return apiCall(
        "POST",
        `/api/projects/${pid}/nodes/${encodeURIComponent(String(args.nodeId ?? ""))}/run`,
        {
          dryRun: args.dryRun,
          note: args.note,
          requestedBy: args.requestedBy || "stdio-mcp",
          autoApproveFromUi: false,
        }
      );
    case "get_job_status":
      return apiCall(
        "GET",
        `/api/projects/${pid}/jobs/${encodeURIComponent(String(args.jobId ?? ""))}`
      );
    case "get_media_path": {
      if (args.analysisId) {
        return apiCall(
          "GET",
          `/api/projects/${pid}/replication/${encodeURIComponent(String(args.analysisId))}`
        );
      }
      const canvasRes = await apiCall("GET", `/api/projects/${pid}/canvas`);
      if (canvasRes.isError) return canvasRes;
      const canvas = JSON.parse(canvasRes.content[0].text) as {
        nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>;
      };
      const node = canvas.nodes.find((n) => n.id === args.nodeId);
      if (!node) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: JSON.stringify({ error: { code: "NOT_FOUND", message: `找不到節點 ${String(args.nodeId)}` } }) }],
        };
      }
      if (node.type === "result") {
        const takes = (node.data.takes as Array<Record<string, unknown>>) || [];
        const chosen =
          (args.takeId
            ? takes.find((t) => t.takeId === args.takeId)
            : takes.find((t) => t.takeId === node.data.selectedTakeId)) ??
          takes[takes.length - 1];
        return {
          content: [{ type: "text" as const, text: JSON.stringify(chosen ?? { error: "尚無成品" }, null, 2) }],
        };
      }
      return {
        content: [{ type: "text" as const, text: JSON.stringify(node.data, null, 2) }],
      };
    }
    case "list_ideas":
      return apiCall("GET", `/api/projects/${pid}/ideas`);
    case "get_idea_bundle": {
      const iid = encodeURIComponent(String(args.ideaId ?? ""));
      const [bundleRes, styleRes] = await Promise.all([
        apiCall("GET", `/api/projects/${pid}/ideas/${iid}`),
        apiCall("GET", `/api/projects/${pid}/style`),
      ]);
      if (bundleRes.isError) return bundleRes;
      if (styleRes.isError) return bundleRes;
      try {
        const bundle = JSON.parse(bundleRes.content[0].text) as Record<string, unknown>;
        const activeStyle = JSON.parse(styleRes.content[0].text) as unknown;
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ ...bundle, activeStyle }, null, 2),
            },
          ],
        };
      } catch {
        return bundleRes;
      }
    }
    case "create_idea":
      return apiCall("POST", `/api/projects/${pid}/ideas`, {
        title: args.title,
        episodeId: args.episodeId,
      });
    case "patch_idea_stage": {
      const iid = encodeURIComponent(String(args.ideaId ?? ""));
      const stg = encodeURIComponent(String(args.stage ?? ""));
      return apiCall("PATCH", `/api/projects/${pid}/ideas/${iid}/stages/${stg}`, {
        expectedIdeaRevision: args.expectedIdeaRevision,
        outputText: args.outputText ?? args.text,
        storyboardPatch: args.storyboardPatch,
        promptEdit: args.promptEdit,
        summary: args.summary,
        author: args.author || "stdio-mcp",
      });
    }
    case "run_idea_stage": {
      const iid = encodeURIComponent(String(args.ideaId ?? ""));
      const { projectId: _p, ideaId: _i, ...rest } = args;
      return apiCall("POST", `/api/projects/${pid}/ideas/${iid}/runs`, rest);
    }
    case "export_idea_prompts_to_canvas": {
      const iid = encodeURIComponent(String(args.ideaId ?? ""));
      return apiCall("POST", `/api/projects/${pid}/ideas/${iid}/prompts/to-canvas`, {
        expectedRevision: args.expectedRevision,
        episodeId: args.episodeId,
        clipIds: args.clipIds,
        updatedBy: args.updatedBy || "stdio-mcp",
      });
    }
    case "list_style_presets": {
      const hasProject =
        typeof args.projectId === "string" && args.projectId.trim().length > 0;
      if (!hasProject) {
        return apiCall("GET", "/api/styles");
      }
      const [libRes, styleRes] = await Promise.all([
        apiCall("GET", "/api/styles"),
        apiCall("GET", `/api/projects/${pid}/style`),
      ]);
      if (libRes.isError) return libRes;
      if (styleRes.isError) return styleRes;
      try {
        const lib = JSON.parse(libRes.content[0].text) as Record<string, unknown>;
        const activeStyle = JSON.parse(styleRes.content[0].text) as unknown;
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ ...lib, activeStyle }, null, 2),
            },
          ],
        };
      } catch {
        return libRes;
      }
    }
    case "set_project_style": {
      const { projectId: _p, ...rest } = args;
      return apiCall("PUT", `/api/projects/${pid}/style`, rest);
    }
    case "generate_shot_keyframes": {
      const iid = encodeURIComponent(String(args.ideaId ?? ""));
      const { projectId: _p, ideaId: _i, dryRun, ...rest } = args;
      const endpoint =
        dryRun === true
          ? `/api/projects/${pid}/ideas/${iid}/keyframes/quote`
          : `/api/projects/${pid}/ideas/${iid}/keyframes/generate`;
      return apiCall("POST", endpoint, rest);
    }
    case "assemble_episode_video": {
      const { projectId: _p, ...rest } = args;
      return apiCall("POST", `/api/projects/${pid}/assemblies`, rest);
    }
    case "list_episode_assemblies":
      return apiCall("GET", `/api/projects/${pid}/assemblies`);
    case "list_renoise_subjects": {
      const qs = new URLSearchParams();
      if (typeof args.kind === "string" && args.kind) qs.set("kind", args.kind);
      if (typeof args.query === "string" && args.query) qs.set("query", args.query);
      if (args.limit !== undefined && args.limit !== null) {
        qs.set("limit", String(args.limit));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return apiCall("GET", `/api/renoise/subjects${suffix}`);
    }
    case "composite_character_prop": {
      const { projectId: _p, dryRun, ...rest } = args;
      const endpoint =
        dryRun === true
          ? `/api/projects/${pid}/production/composite/quote`
          : `/api/projects/${pid}/production/composite/run`;
      return apiCall("POST", endpoint, rest);
    }
    default:
      return {
        isError: true,
        content: [{ type: "text" as const, text: JSON.stringify({ error: { code: "NOT_FOUND", message: `未知工具：${name}` } }) }],
      };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
