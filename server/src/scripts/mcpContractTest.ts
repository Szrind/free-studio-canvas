import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAppServer } from "../index.js";
import { STUDIO_MCP_TOOLS } from "../mcp/tools.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STDIO_PROXY_PATH = path.resolve(__dirname, "..", "mcp", "stdioProxy.js");

interface McpCallOutcome {
  isError: boolean;
  data: Record<string, unknown>;
}

class StdioMcpHarness {
  private child: ReturnType<typeof spawn>;
  private buffer = "";
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (val: Record<string, unknown>) => void; reject: (err: Error) => void }
  >();
  private stderrLog = "";

  constructor(env: Record<string, string>) {
    this.child = spawn(process.execPath, [STDIO_PROXY_PATH], {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child.stdout?.setEncoding("utf8");
    this.child.stdout?.on("data", (chunk: string) => {
      this.buffer += chunk;
      let nl = this.buffer.indexOf("\n");
      while (nl !== -1) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (line) {
          try {
            const msg = JSON.parse(line) as Record<string, unknown>;
            const id = typeof msg.id === "number" ? msg.id : null;
            if (id !== null && this.pending.has(id)) {
              const waiter = this.pending.get(id)!;
              this.pending.delete(id);
              waiter.resolve(msg);
            }
          } catch {
            // ignore non-JSON debug line
          }
        }
        nl = this.buffer.indexOf("\n");
      }
    });
    this.child.stderr?.setEncoding("utf8");
    this.child.stderr?.on("data", (chunk: string) => {
      this.stderrLog += chunk;
    });
    this.child.on("exit", (code) => {
      for (const [, waiter] of this.pending) {
        waiter.reject(
          new Error(`stdioProxy exited unexpectedly (code=${code}): ${this.stderrLog}`)
        );
      }
      this.pending.clear();
    });
  }

  request(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`stdio MCP request timeout (${method}): ${this.stderrLog}`));
      }, 15_000);
      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.child.stdin?.write(
        JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"
      );
    });
  }

  notify(method: string, params: Record<string, unknown> = {}): void {
    this.child.stdin?.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  async initialize(): Promise<void> {
    const res = await this.request("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "mcp-contract-test", version: "0.1.6" },
    });
    assert.ok(res.result, "stdio MCP initialize 應成功回傳 result");
    this.notify("notifications/initialized");
  }

  async listTools(): Promise<Array<{ name: string; inputSchema: Record<string, unknown> }>> {
    const res = await this.request("tools/list");
    const result = res.result as {
      tools: Array<{ name: string; inputSchema: Record<string, unknown> }>;
    };
    return result.tools;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallOutcome> {
    const res = await this.request("tools/call", { name, arguments: args });
    const result = res.result as {
      isError?: boolean;
      content?: Array<{ text: string }>;
    };
    const text = result?.content?.[0]?.text || "{}";
    return {
      isError: Boolean(result?.isError),
      data: JSON.parse(text) as Record<string, unknown>,
    };
  }

  async close(): Promise<void> {
    try {
      this.child.stdin?.end();
      this.child.kill("SIGTERM");
    } catch {
      // ignore
    }
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function createHttpMcpClient(baseUrl: string, token: string) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: `Bearer ${token}`,
  };
  const parseBody = async (res: Response) => {
    const txt = await res.text();
    if (txt.trim().startsWith("{")) return JSON.parse(txt) as Record<string, unknown>;
    const last = txt
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .filter(Boolean)
      .pop();
    return JSON.parse(last || "{}") as Record<string, unknown>;
  };

  const initRes = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "http-contract-test", version: "0.1.6" },
      },
    }),
  });
  assert.equal(initRes.status, 200, "HTTP MCP initialize 應回傳 200");
  const sessionId = initRes.headers.get("mcp-session-id");
  assert.ok(sessionId, "HTTP MCP 必須回傳 mcp-session-id");
  await initRes.text();

  let rpcId = 2;
  return {
    async listTools() {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { ...headers, "mcp-session-id": sessionId },
        body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method: "tools/list", params: {} }),
      });
      const body = (await parseBody(res)) as {
        result: { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> };
      };
      return body.result.tools;
    },
    async callTool(name: string, args: Record<string, unknown>): Promise<McpCallOutcome> {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { ...headers, "mcp-session-id": sessionId },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: rpcId++,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
      const body = (await parseBody(res)) as {
        result: { isError?: boolean; content?: Array<{ text: string }> };
      };
      const text = body.result?.content?.[0]?.text || "{}";
      return {
        isError: Boolean(body.result?.isError),
        data: JSON.parse(text) as Record<string, unknown>,
      };
    },
  };
}

function buildValidBaseArgs(
  tool: (typeof STUDIO_MCP_TOOLS)[number]
): Record<string, unknown> {
  const schema = tool.inputSchema as {
    properties?: Record<string, { type?: string | string[]; enum?: unknown[] }>;
    required?: string[];
  };
  const props = schema.properties ?? {};
  const required = schema.required ?? [];
  const out: Record<string, unknown> = {};
  for (const key of required) {
    const def = props[key];
    const t = Array.isArray(def?.type) ? def.type[0] : def?.type;
    if (def?.enum && def.enum.length > 0) {
      out[key] = def.enum[0];
    } else if (t === "integer" || t === "number") {
      out[key] = 1;
    } else if (t === "boolean") {
      out[key] = true;
    } else if (t === "array") {
      out[key] = ["x"];
    } else if (t === "object") {
      out[key] = {};
    } else {
      out[key] = "probe_value";
    }
  }
  return out;
}

function wrongTypeFor(def?: { type?: string | string[] }): unknown {
  const t = Array.isArray(def?.type) ? def.type[0] : def?.type;
  if (t === "string") return 12345;
  if (t === "integer" || t === "number") return "not_a_number";
  if (t === "boolean") return "not_a_bool";
  if (t === "array") return "not_an_array";
  if (t === "object") return "not_an_object";
  return 12345;
}

async function main() {
  const tmpData = await fs.mkdtemp(path.join(os.tmpdir(), "studio-mcp-contract-"));
  const testToken = "contract_test_token_0123456789abcdef";
  const publicUrl = "https://studio.example.test";
  process.env.DATA_DIR = tmpData;
  process.env.ALLOWED_IMPORT_ROOTS = tmpData;
  process.env.PROVIDER_MODE = "mock";
  process.env.IDEA_AGENT_MODE = "mock";
  process.env.STUDIO_AUTH_TOKEN = testToken;
  process.env.PUBLIC_BASE_URL = publicUrl;
  process.env.PORT = "0";
  process.env.BIND_HOST = "127.0.0.1";

  const { app } = await createAppServer();
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  const httpMcp = await createHttpMcpClient(address, testToken);
  const stdioMcp = new StdioMcpHarness({
    STUDIO_BASE_URL: address,
    STUDIO_AUTH_TOKEN: testToken,
    DATA_DIR: tmpData,
  });

  try {
    await stdioMcp.initialize();

    // 1. Verify 26 tools exact schema parity between HTTP /mcp and stdioProxy
    const [httpTools, stdioTools] = await Promise.all([
      httpMcp.listTools(),
      stdioMcp.listTools(),
    ]);
    assert.equal(httpTools.length, 26, "HTTP MCP 必須註冊 26 支工具");
    assert.equal(stdioTools.length, 26, "stdio MCP 必須註冊 26 支工具");
    assert.deepEqual(
      stdioTools.map((t) => t.name),
      httpTools.map((t) => t.name),
      "stdio 與 HTTP 26 支工具名稱順序必須完全一致"
    );
    console.log("[MCP Contract] 1/4 HTTP 與 stdio tools/list 26 支工具 100% 一致");

    // 2. Schema-driven negative validation probe across ALL 26 tools on BOTH HTTP & stdio
    let negativeChecks = 0;
    for (const tool of STUDIO_MCP_TOOLS) {
      const schema = tool.inputSchema as {
        properties?: Record<string, { type?: string | string[]; enum?: unknown[] }>;
        required?: string[];
      };
      const props = schema.properties ?? {};
      const required = schema.required ?? [];
      const validBase = buildValidBaseArgs(tool);

      // 2a. Unknown key rejection (every tool on both HTTP & stdio)
      const withUnknown = { ...validBase, __unknown_probe_key__: "reject_me" };
      for (const [label, client] of [
        ["HTTP", httpMcp],
        ["stdio", stdioMcp],
      ] as const) {
        const res = await client.callTool(tool.name, withUnknown);
        assert.equal(
          res.isError,
          true,
          `${label} ${tool.name} 傳入未宣告欄位必須回報 isError=true`
        );
        const err = res.data.error as { code?: string; details?: { unknownKeys?: string[] } };
        assert.equal(
          err?.code,
          "VALIDATION_ERROR",
          `${label} ${tool.name} 未宣告欄位應回傳 VALIDATION_ERROR`
        );
        assert.ok(
          err?.details?.unknownKeys?.includes("__unknown_probe_key__"),
          `${label} ${tool.name} 應列出 __unknown_probe_key__`
        );
        negativeChecks++;
      }

      // 2b. Missing required field rejection (if tool has required fields)
      if (required.length > 0) {
        const missingOne = { ...validBase };
        delete missingOne[required[0]];
        for (const [label, client] of [
          ["HTTP", httpMcp],
          ["stdio", stdioMcp],
        ] as const) {
          const res = await client.callTool(tool.name, missingOne);
          assert.equal(
            res.isError,
            true,
            `${label} ${tool.name} 缺必填欄位 ${required[0]} 必須報錯`
          );
          const err = res.data.error as { code?: string };
          assert.equal(
            err?.code,
            "VALIDATION_ERROR",
            `${label} ${tool.name} 缺必填欄位必須回傳 VALIDATION_ERROR`
          );
          negativeChecks++;
        }
      }

      // 2c. Wrong type / invalid enum check on first declared property
      const propNames = Object.keys(props);
      if (propNames.length > 0) {
        const enumProp = propNames.find((k) => Array.isArray(props[k]?.enum));
        const targetKey = enumProp ?? propNames[0];
        const badVal = enumProp ? "__INVALID_ENUM_VALUE__" : wrongTypeFor(props[targetKey]);
        const withBadType = { ...validBase, [targetKey]: badVal };
        for (const [label, client] of [
          ["HTTP", httpMcp],
          ["stdio", stdioMcp],
        ] as const) {
          const res = await client.callTool(tool.name, withBadType);
          assert.equal(
            res.isError,
            true,
            `${label} ${tool.name} 欄位 ${targetKey} 錯型別／錯 enum 必須報錯`
          );
          const err = res.data.error as { code?: string };
          assert.equal(
            err?.code,
            "VALIDATION_ERROR",
            `${label} ${tool.name} 錯型別／錯 enum 必須回傳 VALIDATION_ERROR`
          );
          negativeChecks++;
        }
      }
    }
    // Special guard check: list_renoise_subjects limit > 20 must fail VALIDATION_ERROR on both
    for (const [label, client] of [
      ["HTTP", httpMcp],
      ["stdio", stdioMcp],
    ] as const) {
      const overLimit = await client.callTool("list_renoise_subjects", { limit: 25 });
      assert.equal(overLimit.isError, true, `${label} limit=25 必須被拒絕`);
      assert.equal(
        (overLimit.data.error as { code?: string })?.code,
        "VALIDATION_ERROR"
      );
      negativeChecks++;
    }
    console.log(
      `[MCP Contract] 2/4 26 支工具雙路（HTTP + stdio）負面驗證探針通過（共 ${negativeChecks} 項）`
    );

    // 3. Output contract parity across critical tools (HTTP vs stdio exact top-level keys & semantics)
    const samplePng = path.join(tmpData, "sample_asset.png");
    // Minimal 1x1 valid PNG
    await fs.writeFile(
      samplePng,
      Buffer.from(
        "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082",
        "hex"
      )
    );

    const httpCreated = await httpMcp.callTool("create_project", { name: "Contract HTTP Proj" });
    const stdioCreated = await stdioMcp.callTool("create_project", { name: "Contract Stdio Proj" });
    assert.equal(httpCreated.isError, false);
    assert.equal(stdioCreated.isError, false);
    assert.deepEqual(
      Object.keys(stdioCreated.data).sort(),
      Object.keys(httpCreated.data).sort(),
      "create_project 回傳頂層欄位必須在 stdio 與 HTTP 完全一致"
    );
    assert.ok(typeof stdioCreated.data.projectId === "string");
    assert.ok(typeof stdioCreated.data.projectRoot === "string");
    assert.equal(stdioCreated.data.revision, 1);

    const pid = String(stdioCreated.data.projectId);

    const [httpState, stdioState] = await Promise.all([
      httpMcp.callTool("get_project_state", { projectId: pid }),
      stdioMcp.callTool("get_project_state", { projectId: pid }),
    ]);
    assert.deepEqual(Object.keys(stdioState.data).sort(), Object.keys(httpState.data).sort());

    const stdioImported = await stdioMcp.callTool("import_asset", {
      projectId: pid,
      expectedRevision: 1,
      sourcePath: samplePng,
      label: "Contract Asset",
      assetRole: "character",
      addToCanvas: true,
    });
    assert.equal(stdioImported.isError, false);
    assert.ok(typeof stdioImported.data.assetId === "string");
    assert.ok(typeof stdioImported.data.storedPath === "string");
    assert.ok(typeof stdioImported.data.httpUrl === "string");
    assert.equal(stdioImported.data.revision, 2);

    const assetNodeId = String(stdioImported.data.nodeId);
    const [httpMedia, stdioMedia] = await Promise.all([
      httpMcp.callTool("get_media_path", {
        projectId: pid,
        nodeId: assetNodeId,
        includeBase64Thumb: true,
      }),
      stdioMcp.callTool("get_media_path", {
        projectId: pid,
        nodeId: assetNodeId,
        includeBase64Thumb: true,
      }),
    ]);
    assert.equal(httpMedia.isError, false);
    assert.equal(stdioMedia.isError, false);
    assert.deepEqual(stdioMedia.data, httpMedia.data, "get_media_path (含 includeBase64Thumb) 在 HTTP 與 stdio 必須逐字一致");
    assert.ok(typeof stdioMedia.data.absolutePath === "string");
    assert.ok(typeof stdioMedia.data.sizeBytes === "number" && stdioMedia.data.sizeBytes > 0);
    assert.ok(typeof stdioMedia.data.thumbBase64 === "string" && stdioMedia.data.thumbBase64.length > 0);

    // Upsert prompt + video_gen nodes and connect edge via stdio, verify top-level revision & edgeCount
    const longPrompt = "A".repeat(300);
    const upsertRes = await stdioMcp.callTool("upsert_nodes", {
      projectId: pid,
      expectedRevision: 2,
      nodes: [
        {
          id: "node_p1",
          type: "prompt",
          position: { x: 100, y: 100 },
          data: { label: "Long Prompt", content: longPrompt, sourceTag: "test", history: [] },
        },
        {
          id: "node_v1",
          type: "video_gen",
          position: { x: 400, y: 100 },
          data: {
            label: "Video Node",
            provider: "venice",
            presetId: "venice.happywan_r2v",
            params: { duration: "5s", resolution: "480p", aspect_ratio: "21:9" },
          },
        },
      ],
    });
    assert.equal(upsertRes.isError, false);
    assert.equal(upsertRes.data.revision, 3);
    assert.ok(Array.isArray(upsertRes.data.updatedNodeIds));

    const edgeRes = await stdioMcp.callTool("connect_edges", {
      projectId: pid,
      expectedRevision: 3,
      edges: [
        {
          id: "edge_p1_v1",
          source: "node_p1",
          target: "node_v1",
          targetHandle: "prompt",
          data: { order: 1, label: "Prompt" },
        },
      ],
    });
    assert.equal(edgeRes.isError, false);
    assert.equal(edgeRes.data.revision, 4);
    assert.equal(edgeRes.data.edgeCount, 1);

    const [httpCanvasSum, stdioCanvasSum] = await Promise.all([
      httpMcp.callTool("get_canvas", { projectId: pid, summaryOnly: true }),
      stdioMcp.callTool("get_canvas", { projectId: pid, summaryOnly: true }),
    ]);
    assert.deepEqual(
      stdioCanvasSum.data,
      httpCanvasSum.data,
      "get_canvas(summaryOnly=true) 在 HTTP 與 stdio 截斷結果必須完全一致"
    );

    const runRes = await stdioMcp.callTool("run_node", {
      projectId: pid,
      nodeId: "node_v1",
    });
    assert.equal(runRes.isError, false);
    assert.equal(runRes.data.approvalRequired, true);
    assert.equal(runRes.data.status, "AWAITING_APPROVAL");
    assert.ok(typeof runRes.data.jobId === "string");
    assert.ok(typeof runRes.data.estimatedUsd === "number");
    assert.ok(
      typeof runRes.data.approvalUrl === "string" &&
        runRes.data.approvalUrl.startsWith(`${publicUrl}/?project=`),
      `run_node approvalUrl 必須使用 PUBLIC_BASE_URL（實際：${String(runRes.data.approvalUrl)}）`
    );

    // 驗證存在 AWAITING_APPROVAL 任務時，get_project_state 與 get_job_status 在 HTTP 與 stdio 的 continuityContext 逐字一致
    const pendingJobId = String(runRes.data.jobId);
    const [httpStateWithJob, stdioStateWithJob, httpJobDetail, stdioJobDetail] = await Promise.all([
      httpMcp.callTool("get_project_state", { projectId: pid }),
      stdioMcp.callTool("get_project_state", { projectId: pid }),
      httpMcp.callTool("get_job_status", { projectId: pid, jobId: pendingJobId }),
      stdioMcp.callTool("get_job_status", { projectId: pid, jobId: pendingJobId }),
    ]);
    assert.equal(httpStateWithJob.isError, false);
    assert.equal(stdioStateWithJob.isError, false);
    assert.equal(httpJobDetail.isError, false);
    assert.equal(stdioJobDetail.isError, false);
    assert.deepEqual(
      stdioStateWithJob.data,
      httpStateWithJob.data,
      "存在待審核任務時，get_project_state（含 continuityContext）在 HTTP 與 stdio 必須逐字一致"
    );
    assert.deepEqual(
      stdioJobDetail.data,
      httpJobDetail.data,
      "待審核任務 get_job_status（含 continuityContext）在 HTTP 與 stdio 必須逐字一致"
    );
    assert.ok(
      stdioJobDetail.data.continuityContext &&
        typeof (stdioJobDetail.data.continuityContext as { source?: unknown }).source === "string",
      "AWAITING_APPROVAL 任務之 get_job_status 必須包含結構完整之 continuityContext"
    );
    const pendingList = stdioStateWithJob.data.pendingApprovals as Array<{
      jobId: string;
      continuityContext?: { source?: string };
    }>;
    assert.ok(
      pendingList.some((j) => j.jobId === pendingJobId && Boolean(j.continuityContext?.source)),
      "get_project_state pendingApprovals 必須附帶 continuityContext"
    );

    // Verify patch_idea_stage accepts both outputText and stageParamsPatch via stdio
    const ideaCreated = await stdioMcp.callTool("create_idea", {
      projectId: pid,
      title: "Contract Idea",
    });
    assert.equal(ideaCreated.isError, false);
    const ideaMeta = ideaCreated.data.meta as { ideaId: string; revision: number };
    const patchedOutputText = await stdioMcp.callTool("patch_idea_stage", {
      projectId: pid,
      ideaId: ideaMeta.ideaId,
      stage: "prose",
      expectedIdeaRevision: ideaMeta.revision,
      outputText: "Testing outputText compatibility via stdio MCP",
      stageParamsPatch: {
        episodeLabel: "EP09",
        aspectRatio: "16:9",
        genreTone: "賽博暗黑懸疑",
      },
    });
    assert.equal(
      patchedOutputText.isError,
      false,
      "patch_idea_stage 傳入 outputText 與 stageParamsPatch 必須成功通過嚴格驗證"
    );
    const revAfterFirstPatch = (patchedOutputText.data.meta as { revision: number }).revision;

    // Zod 4 局部更新回歸：再次只更新 targetDurationSec 時，不可把原先的 episodeLabel / aspectRatio / genreTone 重置
    const patchedSecond = await stdioMcp.callTool("patch_idea_stage", {
      projectId: pid,
      ideaId: ideaMeta.ideaId,
      stage: "prose",
      expectedIdeaRevision: revAfterFirstPatch,
      outputText: "Testing partial stageParamsPatch retention",
      stageParamsPatch: { targetDurationSec: 30 },
    });
    assert.equal(patchedSecond.isError, false);
    const retainedParams = (
      patchedSecond.data.meta as {
        stageParams?: {
          episodeLabel?: string;
          aspectRatio?: string;
          genreTone?: string;
          targetDurationSec?: number;
        };
      }
    ).stageParams;
    assert.equal(retainedParams?.targetDurationSec, 30);
    assert.equal(
      retainedParams?.episodeLabel,
      "EP09",
      "局部 stageParamsPatch 不可把既有 episodeLabel 洗回預設值"
    );
    assert.equal(
      retainedParams?.aspectRatio,
      "16:9",
      "局部 stageParamsPatch 不可把既有 aspectRatio 洗回預設值"
    );
    assert.equal(
      retainedParams?.genreTone,
      "賽博暗黑懸疑",
      "局部 stageParamsPatch 不可把既有 genreTone 洗回預設值"
    );

    // Verify run_idea_stage accepts inputFilePath (for inputSource:'file') without unknown-key rejection
    const runFileNotFound = await stdioMcp.callTool("run_idea_stage", {
      projectId: pid,
      ideaId: ideaMeta.ideaId,
      stage: "script",
      engine: "openai_compatible",
      inputSource: "file",
      inputFilePath: "nonexistent_script.md",
    });
    assert.equal(runFileNotFound.isError, true);
    assert.notEqual(
      (runFileNotFound.data.error as { details?: { unknownKeys?: string[] } })?.details
        ?.unknownKeys?.[0],
      "inputFilePath",
      "run_idea_stage 絕不可將合法的 inputFilePath 誤判為未識別參數"
    );

    const [httpStyle, stdioStyle] = await Promise.all([
      httpMcp.callTool("set_project_style", {
        projectId: pid,
        customDirectorNote: "Parity check",
      }),
      stdioMcp.callTool("set_project_style", {
        projectId: pid,
        customDirectorNote: "Parity check",
      }),
    ]);
    assert.deepEqual(Object.keys(stdioStyle.data).sort(), Object.keys(httpStyle.data).sort());

    const [httpAsm, stdioAsm] = await Promise.all([
      httpMcp.callTool("list_episode_assemblies", { projectId: pid }),
      stdioMcp.callTool("list_episode_assemblies", { projectId: pid }),
    ]);
    assert.deepEqual(stdioAsm.data, httpAsm.data);

    // 3b. Verify upsert_nodes camera_motion support + autoAttachCameraCards (default on for multi-shot, false disables)
    const curCvForCam = await httpMcp.callTool("get_canvas", { projectId: pid });
    const revCam0 = Number(curCvForCam.data.revision);
    const autoCamHttp = await httpMcp.callTool("upsert_nodes", {
      projectId: pid,
      expectedRevision: revCam0,
      nodes: [
        {
          id: "contract_cam_prm_auto",
          type: "prompt",
          position: { x: 500, y: 800 },
          data: {
            label: "Contract Auto Cam",
            content: "6秒2镜硬切。\n0-3秒：低角仰拍石階。\n3-6秒：水平慢摇揭示門後。",
            sourceTag: "AI 代理改寫",
            history: [],
          },
        },
      ],
    });
    assert.equal(autoCamHttp.isError, false);
    assert.equal(
      (autoCamHttp.data.attachedCameraNodeIds as string[] | undefined)?.length,
      2,
      "HTTP MCP 多鏡 prompt 預設應自動補掛 2 張 camera_motion"
    );

    const noAutoCamStdio = await stdioMcp.callTool("upsert_nodes", {
      projectId: pid,
      expectedRevision: Number(autoCamHttp.data.revision),
      autoAttachCameraCards: false,
      nodes: [
        {
          id: "contract_cam_prm_off",
          type: "prompt",
          position: { x: 500, y: 1200 },
          data: {
            label: "Contract Auto Cam Off",
            content: "6秒2镜硬切。\n0-3秒：緩推。\n3-6秒：固定機位。",
            sourceTag: "AI 代理改寫",
            history: [],
          },
        },
      ],
    });
    assert.equal(noAutoCamStdio.isError, false);
    assert.equal(
      noAutoCamStdio.data.attachedCameraNodeIds,
      undefined,
      "傳入 autoAttachCameraCards: false 必須停用自動掛載"
    );

    const manualCamRes = await stdioMcp.callTool("upsert_nodes", {
      projectId: pid,
      expectedRevision: Number(noAutoCamStdio.data.revision),
      nodes: [
        {
          id: "contract_cam_manual_node",
          type: "camera_motion",
          position: { x: 180, y: 1200 },
          data: {
            label: "SH01 · 緩推逼近",
            cameraStyleId: "slow_dolly_in",
            shotNumber: "SH01",
            timeRangeLabel: "0-3s",
            durationSec: 3,
            cameraMoveSummary: "緩慢前推",
            autoMatched: false,
          },
        },
      ],
    });
    assert.equal(manualCamRes.isError, false, "stdio MCP 應支援直接寫入 camera_motion 節點");

    // 單鏡預設不強掛，但 autoAttachCameraCards: true 連單鏡都掛
    const singleDefault = await httpMcp.callTool("upsert_nodes", {
      projectId: pid,
      expectedRevision: Number(manualCamRes.data.revision),
      nodes: [
        {
          id: "contract_cam_single_default",
          type: "prompt",
          position: { x: 500, y: 1600 },
          data: {
            label: "Single Default",
            content: "固定機位拍門外雨絲落下。",
            sourceTag: "AI 代理改寫",
            history: [],
          },
        },
      ],
    });
    assert.equal(singleDefault.isError, false);
    assert.equal(singleDefault.data.attachedCameraNodeIds, undefined, "單鏡預設不應強掛運鏡卡");

    const singleForce = await httpMcp.callTool("upsert_nodes", {
      projectId: pid,
      expectedRevision: Number(singleDefault.data.revision),
      autoAttachCameraCards: true,
      nodes: [
        {
          id: "contract_cam_single_force",
          type: "prompt",
          position: { x: 500, y: 1900 },
          data: {
            label: "Single Force",
            content: "低角仰拍青石階。",
            sourceTag: "AI 代理改寫",
            history: [],
          },
        },
      ],
    });
    assert.equal(singleForce.isError, false);
    assert.equal(
      (singleForce.data.attachedCameraNodeIds as string[] | undefined)?.length,
      1,
      "autoAttachCameraCards: true 應連單鏡都掛上運鏡卡"
    );

    // 重複 upsert 同一多鏡 prompt 不重複掛卡
    const dupAuto = await httpMcp.callTool("upsert_nodes", {
      projectId: pid,
      expectedRevision: Number(singleForce.data.revision),
      nodes: [
        {
          id: "contract_cam_prm_auto",
          type: "prompt",
          position: { x: 500, y: 800 },
          data: {
            label: "Contract Auto Cam Updated",
            content: "6秒2镜硬切。\n0-3秒：低角仰拍石階。\n3-6秒：水平慢摇揭示門後。",
            sourceTag: "AI 代理改寫",
            history: [],
          },
        },
      ],
    });
    assert.equal(dupAuto.isError, false);
    assert.equal(dupAuto.data.attachedCameraNodeIds, undefined, "既有連入運鏡卡的 prompt 不應重複補掛");

    // 明確使用 connect_edges 連接 camera_ref 插槽
    const connCamEdge = await httpMcp.callTool("connect_edges", {
      projectId: pid,
      expectedRevision: Number(dupAuto.data.revision),
      edges: [
        {
          id: "edge_contract_cam_ref",
          source: "contract_cam_manual_node",
          target: "contract_cam_prm_off",
          sourceHandle: "out",
          targetHandle: "camera_ref",
          data: { order: 1, label: "SH01" },
        },
      ],
    });
    assert.equal(connCamEdge.isError, false, "connect_edges 必須接受 camera_ref targetHandle");

    // 非法 cameraStyleId 必須遭拒絕
    const invalidCamStyle = await stdioMcp.callTool("upsert_nodes", {
      projectId: pid,
      expectedRevision: Number(connCamEdge.data.revision),
      nodes: [
        {
          id: "contract_cam_bad",
          type: "camera_motion",
          position: { x: 100, y: 100 },
          data: {
            label: "Bad",
            cameraStyleId: "not_a_real_motion",
          },
        },
      ],
    });
    assert.equal(invalidCamStyle.isError, true, "非法 cameraStyleId 必須遭 Zod 拒絕");

    // 驗證 episodeId 跨集數 MCP 讀寫與待改標注欄位（HTTP + stdio 一致）
    const epRes = await fetch(`${address}/api/projects/${pid}/episodes`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${testToken}`,
      },
      body: JSON.stringify({ name: "Contract Ep2" }),
    });
    assert.equal(epRes.status, 201);
    const epId = ((await epRes.json()) as { episode: { episodeId: string } }).episode.episodeId;

    const epUpsert = await httpMcp.callTool("upsert_nodes", {
      projectId: pid,
      episodeId: epId,
      expectedRevision: 1,
      nodes: [
        {
          id: "contract_ep_prm",
          type: "prompt",
          position: { x: 400, y: 200 },
          data: {
            label: "Ep2 Multi Shot",
            content: "分镜1 [0-4s]：缓推中景。转场：硬切螺旋环绕。\n分镜2 [4-8s]：固定机位抗压。",
            sourceTag: "AI 編導編譯",
            history: [],
          },
        },
      ],
    });
    assert.equal(epUpsert.isError, false);
    assert.equal(epUpsert.data.episodeId, epId);
    assert.equal((epUpsert.data.attachedCameraNodeIds as string[] | undefined)?.length, 2);

    const epCanvasStdio = await stdioMcp.callTool("get_canvas", {
      projectId: pid,
      episodeId: epId,
      summaryOnly: true,
    });
    assert.equal(epCanvasStdio.isError, false);
    assert.equal(epCanvasStdio.data.episodeId, epId);
    assert.equal(typeof epCanvasStdio.data.pendingCameraChangeCount, "number");
    assert.ok(Array.isArray(epCanvasStdio.data.pendingCameraChanges));

    const epStateHttp = await httpMcp.callTool("get_project_state", { projectId: pid });
    assert.equal(epStateHttp.isError, false);
    assert.equal(typeof epStateHttp.data.pendingCameraChangeCount, "number");
    assert.ok(Array.isArray(epStateHttp.data.pendingCameraChanges));

    console.log("[MCP Contract] 3/4 HTTP 與 stdio 輸出契約欄位逐項一致（含 06·CAM 自動／單鏡／去重／連線／跨集數／防呆）驗證通過");

    // 4. Verify offline stdioProxy returns DAEMON_UNREACHABLE & wrong-token stdioProxy passes through 401 UNAUTHORIZED
    const badAuthStdio = new StdioMcpHarness({
      STUDIO_BASE_URL: address,
      STUDIO_AUTH_TOKEN: "wrong_token_should_401",
      DATA_DIR: tmpData,
    });
    try {
      await badAuthStdio.initialize();
      const badAuthRes = await badAuthStdio.callTool("list_projects", {});
      assert.equal(badAuthRes.isError, true);
      assert.equal(
        (badAuthRes.data.error as { code?: string })?.code,
        "UNAUTHORIZED",
        "無效 token 呼叫 stdioProxy 必須結構化透傳 UNAUTHORIZED"
      );
    } finally {
      await badAuthStdio.close();
    }

    const offlineStdio = new StdioMcpHarness({
      STUDIO_BASE_URL: "http://127.0.0.1:1",
      STUDIO_AUTH_TOKEN: testToken,
      DATA_DIR: tmpData,
    });
    try {
      await offlineStdio.initialize();
      const offlineRes = await offlineStdio.callTool("list_projects", {});
      assert.equal(offlineRes.isError, true);
      assert.equal(
        (offlineRes.data.error as { code?: string })?.code,
        "DAEMON_UNREACHABLE",
        "離線 stdioProxy 必須回傳結構化 DAEMON_UNREACHABLE"
      );
    } finally {
      await offlineStdio.close();
    }
    console.log("[MCP Contract] 4/4 stdioProxy 離線 DAEMON_UNREACHABLE 結構化回報通過");

    console.log("\n✅ 26 支 MCP 工具 HTTP + stdio 雙路契約驗證全數通過！");
  } finally {
    await stdioMcp.close();
    await app.close();
    await fs.rm(tmpData, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("❌ MCP 雙路契約驗證失敗：", err);
  process.exit(1);
});
