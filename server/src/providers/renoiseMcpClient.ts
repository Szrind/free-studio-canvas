import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StudioError } from "@studio/shared";
import type { RenoiseAuthManager } from "./renoiseAuth.js";

export interface RenoiseToolSummary {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface RenoiseToolCallResult {
  structured: Record<string, unknown> | null;
  rawText: string;
}

/**
 * Renoise 官方 Streamable HTTP MCP Client（Phase 3 核心通訊層）
 * 自動注入 OAuth Bearer 憑證，優先解析官方 structuredContent 並保留 rawText 備援。
 */
export class RenoiseMcpClient {
  constructor(private readonly auth: RenoiseAuthManager) {}

  private async withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const accessToken = await this.auth.getAccessToken();
    const mcpUrl = await this.auth.getActiveMcpUrl();

    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    });

    const client = new Client(
      { name: "studio-canvas-renoise-client", version: "0.4.0" },
      { capabilities: {} }
    );

    try {
      await client.connect(transport);
      return await fn(client);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/401|unauthorized|invalid_token|expired/i.test(msg)) {
        await this.auth.markTokenInvalid().catch(() => undefined);
        throw new StudioError(
          "UNAUTHORIZED",
          "Renoise 登入憑證已過期或失效，請在畫布上方點「連結 Renoise」重新授權。",
          401
        );
      }
      if (err instanceof StudioError) throw err;
      throw new StudioError("PROVIDER_ERROR", `Renoise MCP 通訊失敗：${msg}`, 502);
    } finally {
      await transport.close().catch(() => undefined);
    }
  }

  async listTools(): Promise<RenoiseToolSummary[]> {
    return this.withClient(async (client) => {
      const res = await client.listTools();
      return (res.tools ?? []).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      }));
    });
  }

  async callToolDetailed(
    name: string,
    args: Record<string, unknown> = {}
  ): Promise<RenoiseToolCallResult> {
    return this.withClient(async (client) => {
      const res = await client.callTool({ name, arguments: args });
      const content = Array.isArray(res.content) ? res.content : [];
      const textParts = content
        .filter(
          (item): item is { type: "text"; text: string } =>
            typeof item === "object" &&
            item !== null &&
            (item as { type?: string }).type === "text" &&
            typeof (item as { text?: unknown }).text === "string"
        )
        .map((item) => item.text);

      const rawText = textParts.join("\n").trim();

      if (res.isError) {
        throw new StudioError(
          "PROVIDER_ERROR",
          `Renoise 工具 ${name} 執行錯誤：${rawText || "未知錯誤"}`,
          502
        );
      }

      let structured: Record<string, unknown> | null = null;
      if (res.structuredContent && typeof res.structuredContent === "object") {
        structured = res.structuredContent as Record<string, unknown>;
      } else if (rawText.startsWith("{") || rawText.startsWith("[")) {
        try {
          const parsed = JSON.parse(rawText);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            structured = parsed as Record<string, unknown>;
          }
        } catch {
          // 非 JSON 文字回傳則維持 rawText
        }
      }

      return { structured, rawText };
    });
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const detailed = await this.callToolDetailed(name, args);
    if (detailed.structured) {
      return detailed.structured;
    }
    return { rawText: detailed.rawText };
  }

  async getAccount(): Promise<unknown> {
    return this.callTool("get_account", {});
  }

  async listModels(models?: string[]): Promise<unknown> {
    return this.callTool("list_models", models && models.length > 0 ? { models } : {});
  }

  async searchMedia(params: {
    query?: string;
    kind?: "video" | "image" | "audio";
    source?: "task" | "material";
    limit?: number;
  }): Promise<RenoiseToolCallResult> {
    const args: Record<string, unknown> = {};
    if (params.kind) args.kind = params.kind;
    if (params.source) args.source = params.source;
    if (params.query && params.query.trim()) {
      args.query = params.query.trim().slice(0, 100);
    }
    if (typeof params.limit === "number" && Number.isFinite(params.limit)) {
      args.limit = Math.max(1, Math.min(20, Math.floor(params.limit)));
    }
    return this.callToolDetailed("search_media", args);
  }

  async searchSubjects(
    params: {
      ids?: string[];
      kind?: "character" | "product";
      query?: string;
      limit?: number;
    } = {}
  ): Promise<RenoiseToolCallResult> {
    const args: Record<string, unknown> = {};
    if (Array.isArray(params.ids) && params.ids.length > 0) {
      const cleanedIds = params.ids.map((id) => id.trim()).filter(Boolean);
      if (cleanedIds.length > 0) {
        args.ids = cleanedIds;
      }
    }
    if (!args.ids) {
      if (params.kind) args.kind = params.kind;
      if (params.query && params.query.trim()) {
        args.query = params.query.trim().slice(0, 100);
      }
    }
    if (typeof params.limit === "number" && Number.isFinite(params.limit)) {
      args.limit = Math.max(1, Math.min(20, Math.floor(params.limit)));
    }
    return this.callToolDetailed("search_subjects", args);
  }

  async createSubjects(
    subjects: Array<Record<string, unknown>>
  ): Promise<RenoiseToolCallResult> {
    return this.callToolDetailed("create_subjects", { subjects });
  }

  async saveResultAsMaterial(
    params: Record<string, unknown>
  ): Promise<RenoiseToolCallResult> {
    return this.callToolDetailed("save_result_as_material", params);
  }
}
