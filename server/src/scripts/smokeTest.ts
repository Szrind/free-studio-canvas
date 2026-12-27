import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { JobContinuityContext, JobRecord, StoryboardPayload } from "@studio/shared";
import { createAppServer } from "../index.js";
import { sanitizeClientErrorMessage } from "../core/errorSanitize.js";
import {
  analyzeLighting,
  formatApprovalContinuityLines,
  sanitizeSafeThumbUrl,
} from "../core/continuityResolver.js";
import { isBlockedIp, resolveSafeRedirectChain } from "../core/externalUrlGuard.js";
import { runMediaTool } from "../core/execTool.js";
import { StudioEventBus } from "../core/eventBus.js";
import { IdeaStore } from "../core/ideaStore.js";
import { IdeaContextCompiler } from "../core/ideaContextCompiler.js";
import { TelegramNotifier } from "../core/telegramNotifier.js";

/**
 * Phase 1 + Phase 4A + Phase 4B + 電影風格與鏡頭預覽庫 + Phase 5 進階製片三件套 + 連戲預覽 端對端自動化驗收測試（20 項全程零扣費）
 * 驗證：健康檢查、四層目錄建立、樂觀鎖衝突 (409)、FFmpeg 多場景拉片+2x2拼圖、一鍵轉畫布、
 * Streamable HTTP MCP 26 工具、扣費審核閘門 (AWAITING_APPROVAL)、核准產片、想法演變全流程、
 * 防白屏靜態真 404、多集數子畫布、想法演變 MCP、成片審片流與 Telegram 測試推播、電影風格庫與雙引擎自動注入、
 * 分鏡視覺首幀牆 (16:9 & 9:16)、FFmpeg 單集串片 (fade_black & crossfade)、雙庫合圖減負 (3:4) 與 Phase 5 五支 MCP 工具！
 */
async function main() {
  const rawFetch = globalThis.fetch.bind(globalThis);
  const tmpData = await fs.mkdtemp(path.join(os.tmpdir(), "studio-canvas-e2e-"));
  process.env.DATA_DIR = tmpData;
  process.env.ALLOWED_IMPORT_ROOTS = tmpData;
  process.env.PROVIDER_MODE = "mock";
  process.env.IDEA_AGENT_MODE = "mock";
  process.env.PORT = "0";
  process.env.BIND_HOST = "127.0.0.1";

  const { app, config, store } = await createAppServer();
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  console.log(
    `[E2E] 測試服務啟動於 ${address} (AuthLock: ${config.authToken ? "ON" : "OFF"})`
  );

  // 自動為本機 E2E 請求附上 Authorization: Bearer（若 .env 或環境變數已設定 STUDIO_AUTH_TOKEN，避免 install.sh 首次安裝 401）
  const fetch: typeof globalThis.fetch = (input, init) => {
    const urlStr =
      typeof input === "string"
        ? input
        : input instanceof URL
        ? input.toString()
        : input.url;
    const headers = new Headers(init?.headers);
    if (
      config.authToken &&
      urlStr.startsWith(address) &&
      !headers.has("Authorization")
    ) {
      headers.set("Authorization", `Bearer ${config.authToken}`);
    }
    return rawFetch(input, { ...init, headers });
  };

  try {
    // 0. 安全防護前置檢查：跨站 Origin 封鎖（無 CORS 反射）、Auth Token（停用 ?token= 查詢參數、支援 Bearer 換 HttpOnly Cookie）
    const crossOriginApi = await rawFetch(`${address}/api/projects`, {
      headers: {
        Origin: "https://evil.example",
        ...(config.authToken ? { Authorization: `Bearer ${config.authToken}` } : {}),
      },
    });
    assert.equal(
      crossOriginApi.status,
      403,
      "未授權外部 Origin 呼叫 /api/* 必須回傳 403 FORBIDDEN_ORIGIN"
    );
    assert.equal(
      crossOriginApi.headers.get("access-control-allow-origin"),
      null,
      "未授權外部 Origin 絕不可獲得 Access-Control-Allow-Origin 反射"
    );

    const crossOriginMcp = await rawFetch(`${address}/mcp`, {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(config.authToken ? { Authorization: `Bearer ${config.authToken}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 999, method: "tools/list", params: {} }),
    });
    assert.equal(
      crossOriginMcp.status,
      403,
      "未授權外部 Origin 呼叫 /mcp 必須回傳 403 FORBIDDEN_ORIGIN"
    );

    // 0b. 無 Token 本機模式 DNS Rebinding 防護：同源 GET（不送 Origin）帶外部 Host 必須回 403 FORBIDDEN_HOST
    if (!config.authToken) {
      const rebindRes = await app.inject({
        method: "GET",
        url: "/api/projects",
        headers: { host: "evil.example:41730" },
      });
      assert.equal(
        rebindRes.statusCode,
        403,
        "無 Token 本機模式帶外部 Host 呼叫 GET /api/* 必須被 DNS rebinding 防護攔截 (403)"
      );
      const rebindBody = JSON.parse(rebindRes.body) as { error?: { code?: string } };
      assert.equal(rebindBody.error?.code, "FORBIDDEN_HOST");
    }

    if (config.authToken) {
      const noAuthRes = await rawFetch(`${address}/api/venice/status`);
      assert.equal(noAuthRes.status, 401, "啟用 token 時無認證呼叫 API 必須回傳 401");

      const queryTokRes = await rawFetch(
        `${address}/api/venice/status?token=${encodeURIComponent(config.authToken)}`
      );
      assert.equal(
        queryTokRes.status,
        401,
        "停用 ?token= 查詢參數登入後，僅帶 query token 必須回傳 401"
      );

      const sessionRes = await rawFetch(`${address}/api/auth/session`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.authToken}` },
      });
      assert.equal(sessionRes.status, 200, "Bearer 呼叫 /api/auth/session 應成功");
      const setCookie = sessionRes.headers.get("set-cookie") || "";
      assert.ok(
        setCookie.includes("fsc_auth=") && setCookie.includes("HttpOnly"),
        "/api/auth/session 必須簽發 HttpOnly fsc_auth Cookie"
      );
      const cookiePair = setCookie.split(";")[0];
      const cookieAuthRes = await rawFetch(`${address}/api/venice/status`, {
        headers: { Cookie: cookiePair },
      });
      assert.equal(
        cookieAuthRes.status,
        200,
        "帶 fsc_auth HttpOnly Cookie 呼叫 API 應通過認證"
      );

      // 0c. X-Forwarded-Host 信任邊界：預設 TRUST_PROXY=false 時，非 loopback 來源偽造 Origin + XFH 必須 403；loopback 代理同源應放行 200
      if (!config.trustProxy) {
        const spoofXfh = await app.inject({
          method: "GET",
          url: "/api/projects",
          remoteAddress: "203.0.113.50",
          headers: {
            host: "127.0.0.1:41730",
            origin: "https://spoof.example",
            "x-forwarded-host": "spoof.example",
            authorization: `Bearer ${config.authToken}`,
          },
        });
        assert.equal(
          spoofXfh.statusCode,
          403,
          "非 loopback peer 偽造 Origin + X-Forwarded-Host（TRUST_PROXY=false）必須回 403"
        );

        const loopbackXfh = await app.inject({
          method: "GET",
          url: "/api/projects",
          remoteAddress: "127.0.0.1",
          headers: {
            host: "127.0.0.1:41730",
            origin: "https://studio.example.com",
            "x-forwarded-host": "studio.example.com",
            authorization: `Bearer ${config.authToken}`,
          },
        });
        assert.equal(
          loopbackXfh.statusCode,
          200,
          "本機 loopback 反向代理帶匹配 Origin + X-Forwarded-Host 應放行 200"
        );

        const ipv4MappedLoopbackXfh = await app.inject({
          method: "GET",
          url: "/api/projects",
          remoteAddress: "::ffff:127.0.0.1",
          headers: {
            host: "127.0.0.1:41730",
            origin: "https://studio.example.com",
            "x-forwarded-host": "studio.example.com",
            authorization: `Bearer ${config.authToken}`,
          },
        });
        assert.equal(
          ipv4MappedLoopbackXfh.statusCode,
          200,
          "IPv4-mapped loopback peer (::ffff:127.0.0.1) 帶匹配 Origin + XFH 應放行 200"
        );
      }
    }

    // 0d. Fastify 原生 4xx 保留、未知路由 404、錯誤脫敏與 SSRF 強化檢查
    const malformedJsonRes = await fetch(`${address}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad json",
    });
    assert.equal(
      malformedJsonRes.status,
      400,
      "malformed JSON 必須保留 Fastify 原生 400，不可吞成 500"
    );
    const malformedBody = (await malformedJsonRes.json()) as {
      error?: { code?: string; requestId?: string };
    };
    assert.equal(malformedBody.error?.code, "FST_ERR_CTP_INVALID_JSON_BODY");
    assert.ok(malformedBody.error?.requestId, "4xx 錯誤回應應附帶 requestId");

    const badMediaTypeRes = await fetch(`${address}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "text/xml" },
      body: "<project/>",
    });
    assert.equal(badMediaTypeRes.status, 415, "不支援的 Content-Type (text/xml) 應回 415");

    const unknownRouteRes = await fetch(`${address}/api/does-not-exist-xyz`);
    assert.equal(unknownRouteRes.status, 404, "未知 API 路由應回 404");

    const sampleForwardWin = ["D:", "Work", "demo", "forward.txt"].join("/");
    const sampleBasicAuth = `https://demo:${"secretpass"}@proxy.example.com/bot123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ123/send?token=abc123&refresh_token=ref999&client_secret=sec888`;
    const sanitized = sanitizeClientErrorMessage(
      new Error(
        `spawn failed at /root/secret/a.txt and /proc/self/environ and /app/data/x and C:\\Users\\demo\\k.txt and ${sampleForwardWin} and \\\\srv\\share\\f and ../../.env and /custom-vol/studio/file.txt via ${sampleBasicAuth} Bearer SuperSecretToken99`
      ),
      [tmpData, "/custom-vol/studio"]
    );
    assert.ok(!sanitized.includes("/root/secret"), "錯誤脫敏應移除 /root 路徑");
    assert.ok(!sanitized.includes("/proc/self"), "錯誤脫敏應移除 /proc 路徑");
    assert.ok(!sanitized.includes("/app/data"), "錯誤脫敏應移除 /app 路徑");
    assert.ok(!sanitized.includes("C:\\Users\\demo"), "錯誤脫敏應移除 Windows 反斜線路徑");
    assert.ok(!sanitized.includes(sampleForwardWin), "錯誤脫敏應移除 Windows 正斜線路徑");
    assert.ok(!sanitized.includes("\\\\srv\\share"), "錯誤脫敏應移除 UNC 路徑");
    assert.ok(!sanitized.includes("../../.env"), "錯誤脫敏應移除相對遍歷路徑");
    assert.ok(!sanitized.includes("/custom-vol/studio"), "錯誤脫敏應移除自訂 extraPaths 路徑");
    assert.ok(!sanitized.includes("secretpass"), "錯誤脫敏應遮蔽 URL Basic Auth 帳密");
    assert.ok(!sanitized.includes("ABCDEFGHIJKLMNOPQRSTUVWXYZ123"), "錯誤脫敏應遮蔽 Telegram Bot Token");
    assert.ok(
      !sanitized.includes("abc123") && !sanitized.includes("ref999") && !sanitized.includes("sec888"),
      "錯誤脫敏應遮蔽查詢 token / refresh_token / client_secret"
    );
    assert.ok(!sanitized.includes("SuperSecretToken99"), "錯誤脫敏應遮蔽 Bearer 憑證");
    assert.ok(!sanitized.includes("http<path>"), "Windows 路徑正則不可誤毀 https:// URL");
    assert.ok(
      sanitized.includes(
        "https://<redacted>@proxy.example.com/bot<redacted>/send?token=<redacted>&refresh_token=<redacted>&client_secret=<redacted>"
      ),
      `錯誤脫敏應完整保留 URL 結構並精準遮蔽各憑證段落，實際輸出：${sanitized}`
    );

    for (const blockedIp of [
      "192.0.2.1",
      "198.51.100.1",
      "203.0.113.1",
      "192.88.99.1",
      "2001:db8::1",
      "2001::1",
      "2002::1",
      "::ffff:0:127.0.0.1",
      "8abc.8.8.8",
      "127.0.0.1",
      "169.254.169.254",
      "64:ff9b::169.254.169.254",
    ]) {
      assert.equal(isBlockedIp(blockedIp), true, `SSRF 防護應阻擋 ${blockedIp}`);
    }
    await assert.rejects(
      () => resolveSafeRedirectChain("http://192.0.2.1/video.mp4"),
      /SSRF|拒絕|攔截/
    );

    // 1. Health, Presets & Venice Status
    const health = await rawFetch(`${address}/api/health`).then((r) => r.json()) as {
      ok: boolean;
      presetCount: number;
    };
    assert.equal(health.ok, true);
    assert.ok(health.presetCount >= 8, "presets.json 應至少載入 8 組模型預設");
    const veniceSt = await fetch(`${address}/api/venice/status`).then((r) => r.json()) as {
      configured: boolean;
      providerMode: string;
      baseUrl: string;
    };
    assert.equal(typeof veniceSt.configured, "boolean");
    assert.ok(veniceSt.baseUrl.startsWith("http"), "Venice 狀態端點應回傳合法 baseUrl");
    console.log("[E2E] 1/20 Health, Presets & Venice Status 通過");

    // 2. 建立專案並驗證四層結構
    const created = await fetch(`${address}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "E2E Free Studio Canvas Demo Test" }),
    }).then((r) => r.json()) as {
      project: { projectId: string };
      manifest: { directories: Record<string, string> };
      canvas: { revision: number };
    };
    const projectId = created.project.projectId;
    assert.equal(created.canvas.revision, 1);
    for (const dirPath of Object.values(created.manifest.directories)) {
      await fs.access(dirPath);
    }
    console.log(`[E2E] 2/20 專案建立與四層目錄驗證通過 (${projectId})`);

    // 3. 樂觀鎖衝突測試
    const conflictRes = await fetch(`${address}/api/projects/${projectId}/canvas`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expectedRevision: 99, upsertNodes: [] }),
    });
    assert.equal(conflictRes.status, 409, "過期 revision 必須回傳 409 REVISION_CONFLICT");
    const conflictBody = (await conflictRes.json()) as { error: { code: string } };
    assert.equal(conflictBody.error.code, "REVISION_CONFLICT");
    console.log("[E2E] 3/20 樂觀鎖 expectedRevision 衝突防護通過");

    // 4a. SSRF 防護驗證：禁止非 http(s) scheme、loopback、RFC1918 私網與雲端中繼資料 IP
    for (const blockedUrl of [
      "file:///etc/passwd",
      "ftp://example.com/video.mp4",
      "http://127.0.0.1:41730/api/health",
      "http://localhost:41730/api/health",
      "http://169.254.169.254/latest/meta-data/",
      "http://[64:ff9b::169.254.169.254]/latest/meta-data/",
      "http://10.0.0.1/internal.mp4",
    ]) {
      const ssrfRes = await fetch(`${address}/api/projects/${projectId}/replication/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceUrl: blockedUrl }),
      });
      assert.equal(
        ssrfRes.status,
        400,
        `SSRF 防護應攔截危險 sourceUrl：${blockedUrl}（實際狀態 ${ssrfRes.status}）`
      );
    }

    // 4. 用 FFmpeg 合成一段 3 場不同色塊切鏡測試影片（含音軌）並執行拉片拆解
    const sampleVideo = path.join(tmpData, "sample_3shots.mp4");
    await runMediaTool(config.ffmpegPath, [
      "-y",
      "-f", "lavfi", "-i", "color=c=red:s=640x360:d=1.5",
      "-f", "lavfi", "-i", "color=c=blue:s=640x360:d=1.5",
      "-f", "lavfi", "-i", "color=c=green:s=640x360:d=1.5",
      "-f", "lavfi", "-i", "sine=frequency=520:sample_rate=48000:duration=4.5",
      "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
      "-map", "[v]", "-map", "3:a",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
      sampleVideo,
    ]);

    const analysis = await fetch(`${address}/api/projects/${projectId}/replication/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        localVideoPath: sampleVideo,
        sceneThreshold: 0.2,
        minShotDurationSec: 0.8,
      }),
    }).then((r) => r.json()) as {
      analysisId: string;
      shots: Array<{ shotIndex: number }>;
      contactSheets: Array<{ filePath: string }>;
      audioTrackPath?: string;
    };
    assert.ok(analysis.shots.length >= 2, `預期至少切出 2 鏡，實際 ${analysis.shots.length}`);
    assert.ok(analysis.contactSheets.length >= 1, "應產出至少 1 張 2x2 拼圖");
    assert.ok(analysis.audioTrackPath, "應分離出音軌 WAV");
    await fs.access(analysis.contactSheets[0].filePath);
    console.log(`[E2E] 4/20 FFmpeg 拉片拆解通過（切出 ${analysis.shots.length} 鏡 ＋ 2x2 拼圖 ＋ WAV 音軌）`);

    // 5. 一鍵轉畫布
    const built = await fetch(
      `${address}/api/projects/${projectId}/replication/${analysis.analysisId}/to-canvas`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: 1,
          includeImageNodes: false,
          includeVideoNodes: true,
        }),
      }
    ).then((r) => r.json()) as { revision: number; createdNodeIds: string[] };
    assert.equal(built.revision, 2);
    const vidNodeId = built.createdNodeIds.find((id) => id.startsWith("node_vid_"));
    assert.ok(vidNodeId, "應建立影片生成節點");
    console.log(`[E2E] 5/20 一鍵轉畫布通過（新增 ${built.createdNodeIds.length} 個節點）`);

    // 6. Streamable HTTP MCP 實測（initialize + tools/list + tools/call run_node 觸發人工審核閘門）
    const mcpHeaders = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    const initRes = await fetch(`${address}/mcp`, {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "e2e-client", version: "1.0.0" },
        },
      }),
    });
    assert.equal(initRes.status, 200);
    const sessionId = initRes.headers.get("mcp-session-id");
    assert.ok(sessionId, "MCP 應回傳 mcp-session-id");

    const parseMcpBody = async (r: Response) => {
      const txt = await r.text();
      if (txt.trim().startsWith("{")) return JSON.parse(txt);
      const dataLine = txt
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .pop();
      return JSON.parse(dataLine || "{}");
    };

    let mcpRpcId = 10;
    const callMcpTool = async <T = Record<string, unknown>>(
      toolName: string,
      toolArgs: Record<string, unknown>
    ): Promise<{ isError: boolean; data: T }> => {
      const res = await fetch(`${address}/mcp`, {
        method: "POST",
        headers: { ...mcpHeaders, "mcp-session-id": sessionId },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: mcpRpcId++,
          method: "tools/call",
          params: { name: toolName, arguments: toolArgs },
        }),
      });
      const payload = (await parseMcpBody(res)) as {
        result: { isError?: boolean; content: Array<{ text: string }> };
      };
      const text = payload.result?.content?.[0]?.text || "{}";
      return {
        isError: Boolean(payload.result?.isError),
        data: JSON.parse(text) as T,
      };
    };

    const listRes = await fetch(`${address}/mcp`, {
      method: "POST",
      headers: { ...mcpHeaders, "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    const listPayload = (await parseMcpBody(listRes)) as {
      result: { tools: Array<{ name: string }> };
    };
    assert.equal(
      listPayload.result.tools.length,
      26,
      "MCP 必須精準暴露 26 個工具（原 13 支＋想法演變 6 支＋風格庫 2 支＋Phase 5 製片三件套 5 支）"
    );
    const toolNameSet = new Set(listPayload.result.tools.map((t) => t.name));
    for (const requiredTool of [
      "generate_shot_keyframes",
      "assemble_episode_video",
      "list_episode_assemblies",
      "list_renoise_subjects",
      "composite_character_prop",
    ]) {
      assert.ok(toolNameSet.has(requiredTool), `MCP 工具清單必須包含 ${requiredTool}`);
    }

    const runCallRes = await fetch(`${address}/mcp`, {
      method: "POST",
      headers: { ...mcpHeaders, "mcp-session-id": sessionId },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "run_node",
          arguments: { projectId, nodeId: vidNodeId, requestedBy: "hermes-e2e" },
        },
      }),
    });
    const runCallPayload = (await parseMcpBody(runCallRes)) as {
      result: { content: Array<{ text: string }> };
    };
    const runResult = JSON.parse(runCallPayload.result.content[0].text) as {
      approvalRequired: boolean;
      status: string;
      jobId: string;
    };
    assert.equal(runResult.approvalRequired, true);
    assert.equal(runResult.status, "AWAITING_APPROVAL");
    console.log(`[E2E] 6/20 Streamable HTTP MCP 26 工具與扣費審核閘門攔截通過 (jobId=${runResult.jobId})`);

    // 7. 模擬使用者在瀏覽器核准扣費 → 等待產出真實 take_1.mp4 → 驗證 manifest 落盤
    await fetch(`${address}/api/projects/${projectId}/jobs/${runResult.jobId}/approve`, {
      method: "POST",
    });

    let jobStatus = "QUEUED";
    let outputPath = "";
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 400));
      const j = (await fetch(
        `${address}/api/projects/${projectId}/jobs/${runResult.jobId}`
      ).then((r) => r.json())) as { status: string; outputPath?: string };
      jobStatus = j.status;
      outputPath = j.outputPath || "";
      if (jobStatus === "SUCCEEDED" || jobStatus === "FAILED") break;
    }
    assert.equal(jobStatus, "SUCCEEDED", `任務應成功落盤，目前狀態：${jobStatus}`);
    await fs.access(outputPath);
    console.log(`[E2E] 7/20 瀏覽器核准 → Mock FFmpeg 真實產片落盤通過 (${outputPath})`);

    // === Phase 4A 想法演變與防白屏靜態驗收（8/20 - 11/20，全程零扣費）===
    // 8. 雙引擎零 LLM 狀態探測 ＋ 匯入 Renoise 素材表 ＋ 想法演變跳關生成分鏡 ＋ 路徑穿越/字數硬上限
    const agentsRes = (await fetch(`${address}/api/agents/status`).then((r) => r.json())) as {
      agents: Array<{ engineId: string; status: string }>;
    };
    assert.ok(agentsRes.agents.length >= 1, "應至少回傳通用文字引擎狀態");

    await fetch(`${address}/api/projects/${projectId}/assets/import-renoise-map`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        materialMap: {
          characters: { C01_Hero: "material:900001", C02_Mentor: "material:900002" },
          props: { P01_Lantern: "material:900003" },
          scenes: { S01_OldCourtyard: "material:900004" },
          audio: { A01_VoiceHero: "material:900005", A02_VoiceMentor: "material:900006" },
        },
        addToCanvas: false,
      }),
    });

    const traversalRes = await fetch(
      `${address}/api/projects/${projectId}/scripts-files/content?path=../../etc/passwd`
    );
    assert.equal(traversalRes.status, 400, "路徑穿越必須回 400");

    const ideaCreated = (await fetch(`${address}/api/projects/${projectId}/ideas`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "EP01:測試<非法>字元" }),
    }).then((r) => r.json())) as { meta: { ideaId: string; slug: string; revision: number } };
    const ideaId = ideaCreated.meta.ideaId;
    assert.ok(!/[<>:"/\\|?*]/.test(ideaCreated.meta.slug), "slug 必須清理 Windows 非法字元");

    const overLimitRes = await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/runs`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: "storyboard",
          engine: "hermes",
          inputSource: "paste",
          inputText: "字".repeat(15005),
        }),
      }
    );
    assert.equal(overLimitRes.status, 400, "超過 15,000 字硬上限必須回 400");

    // 獨立跳關直接跑 Stage 3 劇本轉分鏡
    const sbRunRes = (await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/runs`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: "storyboard",
          engine: "hermes",
          inputSource: "paste",
          inputText: "場次01：C01 站在 S01 老巷木門外，門縫中 C02 低聲說別進來。",
        }),
      }
    ).then((r) => r.json())) as { run: { runId: string } };

    let sbRunStatus = "QUEUED";
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 120));
      const r = (await fetch(
        `${address}/api/projects/${projectId}/ideas/${ideaId}/runs/${sbRunRes.run.runId}`
      ).then((x) => x.json())) as { run: { status: string } };
      sbRunStatus = r.run.status;
      if (sbRunStatus === "SUCCEEDED" || sbRunStatus === "FAILED") break;
    }
    assert.equal(sbRunStatus, "SUCCEEDED");

    const bundle1 = (await fetch(`${address}/api/projects/${projectId}/ideas/${ideaId}`).then(
      (r) => r.json()
    )) as {
      meta: { revision: number };
      stages: {
        storyboard: {
          version: number;
          data: {
            shots: Array<{
              shotId: string;
              shotNumber: string;
              matchedAssets: Array<{ assetCode: string; bindStatus: string }>;
            }>;
          };
        };
      };
    };
    const shots1 = bundle1.stages.storyboard.data.shots;
    assert.ok(shots1.length >= 3, "應水合出至少 3 鏡");
    assert.equal(shots1[0].shotNumber, "SH01", "鏡號必須為 SH01 避開場景碼 S01");
    assert.ok(
      shots1[0].matchedAssets.some((a) => a.assetCode === "C01" && a.bindStatus === "bound_material"),
      "應確定性自動綁定 C01 @material"
    );
    console.log("[E2E] 8/20 想法演變跳關分鏡、SH01 命名、@material 綁定與字數/路徑護欄通過");

    // 9. 鎖定鏡硬隔離 ＋ 3-Way 合併衝突偵測
    const lockShotId = shots1[1].shotId;
    const targetShotId = shots1[0].shotId;
    const lockPatchRes = (await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/stages/storyboard`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedIdeaRevision: bundle1.meta.revision,
          storyboardPatch: {
            shotUpdates: [{ shotId: lockShotId, patch: { approvalStatus: "approved_locked" } }],
          },
        }),
      }
    ).then((r) => r.json())) as { meta: { revision: number } };

    // 送 AGY 點評修訂（mock 會故意企圖刪除已鎖定鏡，檢驗後端硬攔截）
    const revRunRes = (await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/runs`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: "storyboard",
          kind: "revise_storyboard",
          engine: "agy",
          shotComments: { [targetShotId]: "加強壓抑感" },
        }),
      }
    ).then((r) => r.json())) as { run: { runId: string } };

    let proposalId = "";
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 120));
      const r = (await fetch(
        `${address}/api/projects/${projectId}/ideas/${ideaId}/runs/${revRunRes.run.runId}`
      ).then((x) => x.json())) as { run: { status: string; resultProposalId?: string } };
      if (r.run.status === "SUCCEEDED") {
        proposalId = r.run.resultProposalId || "";
        break;
      }
    }
    assert.ok(proposalId, "修訂提案應建立成功");

    const bundle2 = (await fetch(`${address}/api/projects/${projectId}/ideas/${ideaId}`).then(
      (r) => r.json()
    )) as {
      meta: { revision: number };
      pendingProposal: {
        continuityConflictAlerts: Array<{ shotId: string }>;
        targetPatches: Array<{ op: string }>;
      };
    };
    assert.ok(
      bundle2.pendingProposal.continuityConflictAlerts.some((a) => a.shotId === lockShotId),
      "已鎖定鏡刪除企圖必須被硬攔截進 continuityConflictAlerts"
    );

    // 模擬等待 AI 期間手動改同一顆目標鏡 → 觸發 409 SHOT_MERGE_CONFLICT
    const manualRes = (await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/stages/storyboard`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedIdeaRevision: bundle2.meta.revision,
          storyboardPatch: {
            shotUpdates: [{ shotId: targetShotId, patch: { soundHint: "手動微調聲景" } }],
          },
        }),
      }
    ).then((r) => r.json())) as { meta: { revision: number } };

    const conflictApply = await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/proposals/${proposalId}/apply`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedIdeaRevision: manualRes.meta.revision,
          acceptedTargetIndices: [0],
          acceptedAdjacentIndices: [],
        }),
      }
    );
    assert.equal(conflictApply.status, 409, "手動與 AI 改同鏡必須回 409 SHOT_MERGE_CONFLICT");

    // 帶 forceOverwriteShotIds 明確覆蓋採納
    const forceApply = await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/proposals/${proposalId}/apply`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedIdeaRevision: manualRes.meta.revision,
          acceptedTargetIndices: [0],
          acceptedAdjacentIndices: [],
          forceOverwriteShotIds: [targetShotId],
        }),
      }
    );
    assert.equal(forceApply.status, 200, "明確確認覆蓋後應成功採納提案");
    assert.ok(lockPatchRes.meta.revision > 0);
    console.log("[E2E] 9/20 鎖定鏡硬攔截與 Shot 級 3-Way 合併衝突防護通過");

    // 10. Stage 4 逐 Clip 獨立編譯 ＋ {{ASSET:...}} 零殘留展開 ＋ 0-Token Rebind ＋ 血統防重複展開畫布
    const prmRunRes = (await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/runs`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: "prompts",
          kind: "compile_prompts",
          engine: "hermes",
        }),
      }
    ).then((r) => r.json())) as { run: { runId: string } };

    let prmStatus = "QUEUED";
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 120));
      const r = (await fetch(
        `${address}/api/projects/${projectId}/ideas/${ideaId}/runs/${prmRunRes.run.runId}`
      ).then((x) => x.json())) as { run: { status: string } };
      prmStatus = r.run.status;
      if (prmStatus === "SUCCEEDED" || prmStatus === "FAILED") break;
    }
    assert.equal(prmStatus, "SUCCEEDED");

    const bundle3 = (await fetch(`${address}/api/projects/${projectId}/ideas/${ideaId}`).then(
      (r) => r.json()
    )) as {
      meta: { revision: number };
      stages: {
        storyboard?: {
          data?: {
            shots: Array<{ shotNumber: string; cameraStyleId?: string }>;
          };
        };
        prompts: {
          version: number;
          data: {
            clips: Array<{
              clipId: string;
              compiledPrompt: string;
              hardBlockers: unknown[];
              shotCameraBindings?: Array<{ shotNumber: string; cameraStyleId: string }>;
            }>;
          };
        };
      };
    };
    const clip0 = bundle3.stages.prompts.data.clips[0];
    assert.ok(!clip0.compiledPrompt.includes("{{ASSET:"), "展開後嚴禁殘留 {{ASSET:...}}");
    assert.ok(clip0.compiledPrompt.includes("@material:900001"), "應確定性展開為真實 @material ID");
    assert.equal(clip0.hardBlockers.length, 0);

    // 跨引擎 0-Token Rebind 必須被硬拒絕
    const crossRebind = await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/prompts/rebind`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedIdeaRevision: bundle3.meta.revision,
          clipId: clip0.clipId,
          targetPlatform: "venice",
          targetEngine: "wan_3_0",
        }),
      }
    );
    assert.equal(crossRebind.status, 400, "跨引擎 0-Token rebind 必須被拒絕");

    // 同引擎 Renoise -> Venice 0-Token Rebind 必須成功產出 v+1
    const sameRebind = await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/prompts/rebind`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedIdeaRevision: bundle3.meta.revision,
          clipId: clip0.clipId,
          targetPlatform: "venice",
        }),
      }
    );
    assert.equal(sameRebind.status, 200);

    // 展開至畫布並驗證防重複 canvas-sync-status
    const curCanvas = (await fetch(`${address}/api/projects/${projectId}/canvas`).then((r) =>
      r.json()
    )) as { revision: number };
    const toCanvasRes = (await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/prompts/to-canvas`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: curCanvas.revision,
          clipIds: [clip0.clipId],
        }),
      }
    ).then((r) => r.json())) as { exportedClipIds: string[] };
    assert.deepEqual(toCanvasRes.exportedClipIds, [clip0.clipId]);

    const syncStatus = (await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/canvas-sync-status`
    ).then((r) => r.json())) as {
      clips: Array<{ clipId: string; syncState: string }>;
    };
    assert.equal(
      syncStatus.clips.find((c) => c.clipId === clip0.clipId)?.syncState,
      "up_to_date",
      "展開後 canvas-sync-status 必須回報 up_to_date 防重複展開"
    );
    console.log("[E2E] 10/20 Stage 4 編譯、0-Token Rebind、血統防重複展開畫布通過");

    // 11. 靜態防白屏檢查（/assets/ 不存在檔案必回真 404，絕不回傳 200 index.html）
    const fakeChunkRes = await fetch(`${address}/assets/nonexistent-chunk-abc123.js`);
    assert.equal(fakeChunkRes.status, 404, "過期 chunk 請求必須回真 404 防白屏死機");
    console.log("[E2E] 11/20 防部署白屏靜態資源真 404 驗證通過");

    // 12. 單專案多集數（子集）獨立子畫布 CRUD、隔離、指定集數展開與防刪預設集數
    const epList0 = (await fetch(`${address}/api/projects/${projectId}/episodes`).then((r) =>
      r.json()
    )) as { episodes: Array<{ episodeId: string; name: string }> };
    assert.equal(epList0.episodes.length, 1);
    assert.equal(epList0.episodes[0].episodeId, "default");

    const epCreated = (await fetch(`${address}/api/projects/${projectId}/episodes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "EP02 雨夜老巷", copyAssetNodes: false }),
    }).then((r) => r.json())) as {
      episode: { episodeId: string; name: string };
      episodes: Array<{ episodeId: string }>;
    };
    const ep2Id = epCreated.episode.episodeId;
    assert.ok(ep2Id && ep2Id !== "default", "新建立集數應有獨立 episodeId");
    assert.equal(epCreated.episodes.length, 2);

    const ep2Canvas0 = (await fetch(
      `${address}/api/projects/${projectId}/canvas?episodeId=${encodeURIComponent(ep2Id)}`
    ).then((r) => r.json())) as { episodeId: string; revision: number; nodes: unknown[] };
    assert.equal(ep2Canvas0.episodeId, ep2Id);
    assert.equal(ep2Canvas0.revision, 1);
    assert.equal(ep2Canvas0.nodes.length, 0, "全新集數子畫布應為乾淨空白");

    const ep2Patched = (await fetch(`${address}/api/projects/${projectId}/canvas`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        expectedRevision: 1,
        episodeId: ep2Id,
        upsertNodes: [
          {
            id: "node_ep2_prompt_1",
            type: "prompt",
            position: { x: 100, y: 120 },
            data: {
              label: "EP02 專屬提示詞",
              content: "雨夜老巷木門特寫",
              sourceTag: "測試",
              history: [],
            },
          },
        ],
      }),
    }).then((r) => r.json())) as { canvas: { revision: number; nodes: Array<{ id: string }> } };
    assert.equal(ep2Patched.canvas.revision, 2);
    assert.equal(ep2Patched.canvas.nodes.length, 1);

    const defaultCanvasAfter = (await fetch(`${address}/api/projects/${projectId}/canvas`).then(
      (r) => r.json()
    )) as { nodes: Array<{ id: string }> };
    assert.ok(
      !defaultCanvasAfter.nodes.some((n) => n.id === "node_ep2_prompt_1"),
      "EP02 子畫布節點絕不可污染預設主畫布"
    );

    const ep2Renamed = (await fetch(
      `${address}/api/projects/${projectId}/episodes/${encodeURIComponent(ep2Id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "EP02 老巷雨夜" }),
      }
    ).then((r) => r.json())) as { episode: { name: string } };
    assert.equal(ep2Renamed.episode.name, "EP02 老巷雨夜");

    // 測試從想法演變直接展開完整提示詞到指定集數 EP02
    const toEp2Res = (await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/prompts/to-canvas`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: 2,
          episodeId: ep2Id,
          clipIds: [clip0.clipId],
        }),
      }
    ).then((r) => r.json())) as { exportedClipIds: string[] };
    assert.deepEqual(toEp2Res.exportedClipIds, [clip0.clipId]);

    const ep2SyncStatus = (await fetch(
      `${address}/api/projects/${projectId}/ideas/${ideaId}/canvas-sync-status?episodeId=${encodeURIComponent(ep2Id)}`
    ).then((r) => r.json())) as {
      clips: Array<{ clipId: string; syncState: string }>;
    };
    assert.equal(
      ep2SyncStatus.clips.find((c) => c.clipId === clip0.clipId)?.syncState,
      "up_to_date",
      "指定集數 EP02 的 canvas-sync-status 應正確回報 up_to_date"
    );

    // 禁止刪除 default 集數；可正常刪除自訂集數
    const delDefaultRes = await fetch(
      `${address}/api/projects/${projectId}/episodes/default`,
      { method: "DELETE" }
    );
    assert.equal(delDefaultRes.status, 400, "預設主畫布集數不可被刪除");

    const delEp2Res = await fetch(
      `${address}/api/projects/${projectId}/episodes/${encodeURIComponent(ep2Id)}`,
      { method: "DELETE" }
    );
    assert.equal(delEp2Res.status, 200);
    const delEp2Body = (await delEp2Res.json()) as { episodes: unknown[] };
    assert.equal(delEp2Body.episodes.length, 1);
    console.log("[E2E] 12/20 單專案多集數子畫布隔離、改名、指定展開與刪除防護通過");

    // === Phase 4B 專屬驗收（13/20 - 14/20，全程零扣費）===
    // 13. 透過 Streamable HTTP /mcp 完整實測新增的 6 支想法演變 MCP 工具＋跨 Clip 搬移拆段與鎖定鏡硬保護
    const mcpCreated = await callMcpTool<{ meta: { ideaId: string; revision: number } }>(
      "create_idea",
      { projectId, title: "MCP 4B 演變單測試" }
    );
    assert.equal(mcpCreated.isError, false, "MCP create_idea 應成功");
    const mcpIdeaId = mcpCreated.data.meta.ideaId;
    assert.ok(mcpIdeaId, "MCP create_idea 應回傳 ideaId");

    const mcpList = await callMcpTool<{ ideas: Array<{ ideaId: string }> }>("list_ideas", {
      projectId,
    });
    assert.equal(mcpList.isError, false, "MCP list_ideas 應成功");
    assert.ok(
      mcpList.data.ideas.some((i) => i.ideaId === mcpIdeaId),
      "MCP list_ideas 應包含新建立的演變單"
    );

    const mcpSbRun = await callMcpTool<{ run: { runId: string; status: string } }>(
      "run_idea_stage",
      {
        projectId,
        ideaId: mcpIdeaId,
        stage: "storyboard",
        engine: "hermes",
        inputSource: "paste",
        inputText: "場次01：C01 與 C02 在 S01 老巷門口對峙，油燈映照雨滴。",
      }
    );
    assert.equal(mcpSbRun.isError, false, "MCP run_idea_stage (storyboard) 應成功送單");
    const mcpSbRunId = mcpSbRun.data.run.runId;

    let mcpSbDone = false;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 120));
      const b = await callMcpTool<{
        recentRuns: Array<{ runId: string; status: string }>;
      }>("get_idea_bundle", { projectId, ideaId: mcpIdeaId });
      assert.equal(b.isError, false);
      const found = b.data.recentRuns.find((r) => r.runId === mcpSbRunId);
      if (found?.status === "SUCCEEDED") {
        mcpSbDone = true;
        break;
      }
      if (found?.status === "FAILED") break;
    }
    assert.equal(mcpSbDone, true, "MCP run_idea_stage (storyboard) 應執行成功");

    const mcpBundle1 = await callMcpTool<{
      meta: { revision: number };
      stages: {
        storyboard: {
          data: {
            clips: Array<{ clipId: string }>;
            shots: Array<{ shotId: string; clipId: string; shotNumber: string; approvalStatus: string }>;
          };
        };
      };
    }>("get_idea_bundle", { projectId, ideaId: mcpIdeaId });
    assert.equal(mcpBundle1.isError, false, "MCP get_idea_bundle 應成功");
    const mcpClips1 = mcpBundle1.data.stages.storyboard.data.clips;
    const mcpShots1 = mcpBundle1.data.stages.storyboard.data.shots;
    assert.ok(mcpClips1.length >= 1 && mcpShots1.length >= 3, "MCP 分鏡至少應含 1 段與 3 鏡");
    const origClipId = mcpClips1[0].clipId;
    const lockedTargetShot = mcpShots1[1];
    const movableShot = mcpShots1[2];

    // 13a. 透過 MCP patch_idea_stage 鎖定第 2 鏡
    const mcpLockRes = await callMcpTool<{ meta: { revision: number } }>("patch_idea_stage", {
      projectId,
      ideaId: mcpIdeaId,
      stage: "storyboard",
      expectedIdeaRevision: mcpBundle1.data.meta.revision,
      summary: "MCP 鎖定測試鏡次",
      storyboardPatch: {
        shotUpdates: [{ shotId: lockedTargetShot.shotId, patch: { approvalStatus: "approved_locked" } }],
      },
    });
    assert.equal(mcpLockRes.isError, false, "MCP patch_idea_stage 鎖定鏡次應成功");

    // 13b. 透過 MCP patch_idea_stage 執行 addClip 並同步將未鎖定鏡次移入新段
    const mcpAddClipRes = await callMcpTool<{
      meta: { revision: number };
      version: {
        data: {
          clips: Array<{ clipId: string }>;
          shots: Array<{ shotId: string; clipId: string; shotNumber: string }>;
        };
      };
    }>("patch_idea_stage", {
      projectId,
      ideaId: mcpIdeaId,
      stage: "storyboard",
      expectedIdeaRevision: mcpLockRes.data.meta.revision,
      summary: "MCP 拆出獨立微表情段落",
      storyboardPatch: {
        addClip: {
          title: "MCP 微表情獨立段",
          engine: "seedance_2_5_flash",
          platform: "renoise",
          afterClipId: origClipId,
          moveShotIds: [movableShot.shotId],
        },
      },
    });
    assert.equal(mcpAddClipRes.isError, false, "MCP addClip 並搬移未鎖定鏡應成功");
    const clipsAfterAdd = mcpAddClipRes.data.version.data.clips;
    assert.equal(clipsAfterAdd.length, mcpClips1.length + 1, "應新增 1 個獨立 Clip");
    const newClipId = clipsAfterAdd.find((c) => !mcpClips1.some((o) => o.clipId === c.clipId))?.clipId;
    assert.ok(newClipId, "應分配不撞號的新 CLxx");
    assert.equal(
      mcpAddClipRes.data.version.data.shots.find((s) => s.shotId === movableShot.shotId)?.clipId,
      newClipId,
      "未鎖定鏡次應成功移入新 Clip"
    );

    // 13c. 驗證已鎖定鏡跨 Clip 搬移必須被硬拒絕
    const mcpLockedMoveRes = await callMcpTool<{ error?: { code: string } }>(
      "patch_idea_stage",
      {
        projectId,
        ideaId: mcpIdeaId,
        stage: "storyboard",
        expectedIdeaRevision: mcpAddClipRes.data.meta.revision,
        storyboardPatch: {
          shotUpdates: [{ shotId: lockedTargetShot.shotId, patch: { clipId: newClipId } }],
        },
      }
    );
    assert.equal(mcpLockedMoveRes.isError, true, "搬移已鎖定鏡必須被拒絕");
    assert.equal(mcpLockedMoveRes.data.error?.code, "VALIDATION_ERROR");

    // 13d. 將未鎖定鏡透過 clipId 搬回原段，並用 deleteClipId 刪除 0 鏡空段
    const mcpMoveBackRes = await callMcpTool<{ meta: { revision: number } }>(
      "patch_idea_stage",
      {
        projectId,
        ideaId: mcpIdeaId,
        stage: "storyboard",
        expectedIdeaRevision: mcpAddClipRes.data.meta.revision,
        summary: "MCP 搬回原段",
        storyboardPatch: {
          shotUpdates: [{ shotId: movableShot.shotId, patch: { clipId: origClipId } }],
        },
      }
    );
    assert.equal(mcpMoveBackRes.isError, false, "透過 patch.clipId 搬移未鎖定鏡應成功");

    const mcpDelClipRes = await callMcpTool<{
      meta: { revision: number };
      version: { data: { clips: Array<{ clipId: string }> } };
    }>("patch_idea_stage", {
      projectId,
      ideaId: mcpIdeaId,
      stage: "storyboard",
      expectedIdeaRevision: mcpMoveBackRes.data.meta.revision,
      summary: "MCP 刪除空段",
      storyboardPatch: { deleteClipId: newClipId },
    });
    assert.equal(mcpDelClipRes.isError, false, "刪除 0 鏡空段應成功");
    assert.ok(
      !mcpDelClipRes.data.version.data.clips.some((c) => c.clipId === newClipId),
      "空 Clip 應已從分鏡表中移除"
    );

    // 13e. 透過 MCP run_idea_stage 編譯完整提示詞，再用 export_idea_prompts_to_canvas 零扣費展開畫布
    const mcpPrmRun = await callMcpTool<{ run: { runId: string } }>("run_idea_stage", {
      projectId,
      ideaId: mcpIdeaId,
      stage: "prompts",
      kind: "compile_prompts",
      engine: "agy",
    });
    assert.equal(mcpPrmRun.isError, false, "MCP run_idea_stage (prompts) 應成功送單");

    let mcpPrmDone = false;
    let mcpCompiledClipId = "";
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 120));
      const b = await callMcpTool<{
        recentRuns: Array<{ runId: string; status: string }>;
        stages: { prompts: { data: { clips: Array<{ clipId: string }> } } | null };
      }>("get_idea_bundle", { projectId, ideaId: mcpIdeaId });
      const found = b.data.recentRuns.find((r) => r.runId === mcpPrmRun.data.run.runId);
      if (found?.status === "SUCCEEDED") {
        mcpPrmDone = true;
        mcpCompiledClipId = b.data.stages.prompts?.data.clips[0]?.clipId || "";
        break;
      }
      if (found?.status === "FAILED") break;
    }
    assert.equal(mcpPrmDone, true, "MCP Stage 4 編譯完整提示詞應成功");
    assert.ok(mcpCompiledClipId, "應產出至少 1 條編譯後 Clip");

    const latestCanvasForMcp = (await fetch(`${address}/api/projects/${projectId}/canvas`).then(
      (r) => r.json()
    )) as { revision: number };
    const mcpExportRes = await callMcpTool<{
      exportedClipIds: string[];
      createdNodeIds: string[];
      revision: number;
    }>("export_idea_prompts_to_canvas", {
      projectId,
      ideaId: mcpIdeaId,
      expectedRevision: latestCanvasForMcp.revision,
      clipIds: [mcpCompiledClipId],
      updatedBy: "mcp-e2e-4b",
    });
    assert.equal(mcpExportRes.isError, false, "MCP export_idea_prompts_to_canvas 應成功");
    assert.deepEqual(mcpExportRes.data.exportedClipIds, [mcpCompiledClipId]);
    assert.ok(mcpExportRes.data.createdNodeIds.length >= 3, "應至少建立 prompt/video/result 節點");
    console.log(
      "[E2E] 13/20 6 支想法演變 MCP 工具（含 addClip/跨段搬移/鎖定鏡拒搬/刪空段/展開畫布）全數通過"
    );

    // 14. 跨集數成片審片流 (/takes) 與 Telegram 零 LLM 測試推播（MOCK 安全零外呼）
    const takesAllRes = await fetch(
      `${address}/api/projects/${projectId}/takes?episodeId=all`
    );
    assert.equal(takesAllRes.status, 200);
    const takesAll = (await takesAllRes.json()) as {
      takes: Array<{
        projectId: string;
        episodeId: string;
        episodeName: string;
        nodeId: string;
        nodeLabel: string;
        selected: boolean;
        take: { takeId: string; httpUrl: string; mediaType: string };
      }>;
      total: number;
    };
    assert.equal(takesAll.total, takesAll.takes.length);
    assert.ok(takesAll.takes.length >= 1, "跨集數成片清單應包含第 7 項產出的真實 take");
    const firstTakeItem = takesAll.takes[0];
    assert.equal(firstTakeItem.projectId, projectId);
    assert.equal(typeof firstTakeItem.episodeId, "string");
    assert.equal(typeof firstTakeItem.episodeName, "string");
    assert.ok(firstTakeItem.take.takeId && firstTakeItem.take.httpUrl, "take 結構應完整");

    const tgTestRes = await fetch(
      `${address}/api/projects/${projectId}/notifications/test`,
      { method: "POST" }
    );
    assert.equal(tgTestRes.status, 200);
    const tgTestBody = (await tgTestRes.json()) as {
      sent: boolean;
      skippedReason?: string;
      message?: string;
    };
    assert.equal(tgTestBody.sent, false, "MOCK 測試模式下 Telegram 測試推播必須安全零外呼");
    assert.ok(
      typeof tgTestBody.skippedReason === "string" && tgTestBody.skippedReason.length > 0,
      "MOCK 略過時應回傳明確 skippedReason"
    );
    assert.ok(
      typeof tgTestBody.message === "string" &&
        tgTestBody.message.includes(`project=${encodeURIComponent(projectId)}`),
      "測試推播訊息應含正確專案深層連結"
    );
    console.log(
      "[E2E] 14/20 跨集數成片審片流 (/takes) 與 Telegram 測試推播（MOCK 安全零外呼）通過"
    );

    // === 電影風格 × 鏡頭語言視覺預覽庫全鏈路驗收（15/20 - 16/20，全程零扣費）===
    // 15. 電影風格與鏡頭語言 REST API ＋ 自訂風格 CRUD ＋ 鋪上畫布
    const styleLibRes = await fetch(`${address}/api/styles`);
    assert.equal(styleLibRes.status, 200);
    const styleLib = (await styleLibRes.json()) as {
      filmLooks: Array<{ id: string; name: string }>;
      cameraStyles: Array<{ id: string; name: string }>;
    };
    assert.ok(styleLib.filmLooks.length >= 34, "預設風格庫應至少含 34 套電影與動漫視覺風格");
    assert.ok(styleLib.cameraStyles.length >= 32, "預設風格庫應至少含 32 種鏡頭運鏡語言");

    const putStyleRes = await fetch(`${address}/api/projects/${projectId}/style`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filmLookId: "dark_folk_500t",
        cameraStyleIds: [
          "slow_dolly_in",
          "profile_60_staging",
          "dirty_ots_dialogue",
          "static_locked_breathing",
          "dynamic_light_sweep",
        ],
        customDirectorNote: "室內保持潮濕反光青磚地面，禁拍僵硬正臉",
      }),
    });
    assert.equal(putStyleRes.status, 200);
    const putStyleBody = (await putStyleRes.json()) as {
      activeFilmLook: { id: string; name: string } | null;
      activeCameraStyles: Array<{ id: string }>;
      profile: { customDirectorNote: string };
    };
    assert.equal(putStyleBody.activeFilmLook?.id, "dark_folk_500t");
    assert.equal(putStyleBody.activeCameraStyles.length, 5);

    // 15a. Zod 4 局部更新回歸驗證：單欄位 PUT /style 絕不可把另外兩個已鎖定欄位洗回預設值
    const partialStyleRes = await fetch(`${address}/api/projects/${projectId}/style`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customDirectorNote: "室內保持潮濕反光青磚地面，禁拍僵硬正臉（單欄局部更新驗證）",
      }),
    });
    assert.equal(partialStyleRes.status, 200);
    const partialStyleBody = (await partialStyleRes.json()) as {
      activeFilmLook: { id: string } | null;
      activeCameraStyles: Array<{ id: string }>;
      profile: { customDirectorNote: string };
    };
    assert.equal(
      partialStyleBody.activeFilmLook?.id,
      "dark_folk_500t",
      "單欄位更新 customDirectorNote 不可清空已鎖定的 filmLookId"
    );
    assert.equal(
      partialStyleBody.activeCameraStyles.length,
      5,
      "單欄位更新 customDirectorNote 不可清空已鎖定的 cameraStyleIds"
    );

    const stateWithStyle = (await fetch(`${address}/api/projects/${projectId}/state`).then(
      (r) => r.json()
    )) as {
      activeStyle?: {
        activeFilmLook?: { id: string } | null;
        activeCameraStyles?: Array<{ id: string }>;
      };
    };
    assert.equal(
      stateWithStyle.activeStyle?.activeFilmLook?.id,
      "dark_folk_500t",
      "GET /state 應自動帶出已鎖定的 activeStyle"
    );
    assert.equal(stateWithStyle.activeStyle?.activeCameraStyles?.length, 5);

    const customLookRes = await fetch(`${address}/api/projects/${projectId}/style/custom`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "E2E 銀鹽雨廟 500T",
        enName: "E2E Rain Temple",
        filmStock: "Kodak Vision3 500T",
        directorPromptBlock: "陰雨潮濕青石廟簷與單點昏黃門燈實拍",
      }),
    });
    assert.equal(customLookRes.status, 201);
    const customLookBody = (await customLookRes.json()) as {
      look: { id: string; name: string; isCustom: boolean };
      context: { activeFilmLook: { id: string } | null; customFilmLooks: Array<{ id: string }> };
    };
    const customLookId = customLookBody.look.id;
    assert.ok(customLookId, "建立自訂風格應回傳 look.id");
    assert.equal(customLookBody.context.activeFilmLook?.id, customLookId);

    // 15b. Zod 4 局部設定更新回歸驗證：單欄位 PATCH /settings 絕不可重置 styleProfile / customFilmLooks / 其他開關
    const patchTgRes = await fetch(`${address}/api/projects/${projectId}/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ telegramNotifyEnabled: true }),
    });
    assert.equal(patchTgRes.status, 200);
    const patchApprovalRes = await fetch(`${address}/api/projects/${projectId}/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requireApprovalForPaidRuns: false }),
    });
    assert.equal(patchApprovalRes.status, 200);
    const patchApprovalBody = (await patchApprovalRes.json()) as {
      project: {
        settings: {
          requireApprovalForPaidRuns: boolean;
          telegramNotifyEnabled: boolean;
          styleProfile: { filmLookId: string | null; cameraStyleIds: string[] };
          customFilmLooks: Array<{ name: string }>;
        };
      };
    };
    assert.equal(patchApprovalBody.project.settings.requireApprovalForPaidRuns, false);
    assert.equal(
      patchApprovalBody.project.settings.telegramNotifyEnabled,
      true,
      "單欄位切換 requireApprovalForPaidRuns 不可將 telegramNotifyEnabled 洗回 false"
    );
    assert.equal(
      patchApprovalBody.project.settings.styleProfile.filmLookId,
      customLookId,
      "單欄位 PATCH /settings 不可清空已鎖定的 styleProfile.filmLookId"
    );
    assert.equal(
      patchApprovalBody.project.settings.styleProfile.cameraStyleIds.length,
      5,
      "單欄位 PATCH /settings 不可清空已鎖定的 cameraStyleIds"
    );
    assert.ok(
      patchApprovalBody.project.settings.customFilmLooks.length >= 1,
      "單欄位 PATCH /settings 不可刪除既有的 customFilmLooks"
    );
    // 測完還原安全核准閘門與推播開關
    await fetch(`${address}/api/projects/${projectId}/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requireApprovalForPaidRuns: true, telegramNotifyEnabled: false }),
    });

    const canvasBeforeStyle = (await fetch(`${address}/api/projects/${projectId}/canvas`).then(
      (r) => r.json()
    )) as { revision: number };
    const styleToCanvasRes = await fetch(
      `${address}/api/projects/${projectId}/style/to-canvas`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: canvasBeforeStyle.revision,
          updatedBy: "e2e-style",
        }),
      }
    );
    assert.equal(styleToCanvasRes.status, 200);
    const styleToCanvasBody = (await styleToCanvasRes.json()) as {
      canvas: {
        revision: number;
        nodes: Array<{ id: string; type: string; data: { sourceTag?: string; content?: string } }>;
      };
      createdNodeIds: string[];
    };
    assert.ok(styleToCanvasBody.createdNodeIds.length >= 1, "鋪上畫布應建立至少 1 個風格基準節點");
    assert.ok(
      styleToCanvasBody.canvas.nodes.some(
        (n) => n.type === "prompt" && n.data.sourceTag === "風格鎖定基準"
      ),
      "畫布應新增 sourceTag 為「風格鎖定基準」的節點"
    );

    const delCustomRes = await fetch(
      `${address}/api/projects/${projectId}/style/custom/${encodeURIComponent(customLookId)}`,
      { method: "DELETE" }
    );
    assert.equal(delCustomRes.status, 200);
    const delCustomBody = (await delCustomRes.json()) as {
      activeFilmLook: { id: string } | null;
      customFilmLooks: Array<{ id: string }>;
    };
    assert.ok(
      !delCustomBody.customFilmLooks.some((l) => l.id === customLookId),
      "刪除後 customFilmLooks 應不再包含該自訂風格"
    );
    console.log("[E2E] 15/20 電影風格與鏡頭語言 REST API、自訂風格 CRUD 與鋪上畫布通過");

    // 16. MCP list_style_presets / set_project_style ＋ get_project_state/get_idea_bundle 透出 ＋ IdeaContextCompiler 雙引擎注入驗證
    const mcpStyleList = await callMcpTool<{
      filmLooks: Array<{ id: string }>;
      cameraStyles: Array<{ id: string }>;
      activeStyle?: { profile: { filmLookId: string | null } };
    }>("list_style_presets", { projectId });
    assert.equal(mcpStyleList.isError, false, "MCP list_style_presets 應成功");
    assert.ok(mcpStyleList.data.filmLooks.length >= 34);
    assert.ok(mcpStyleList.data.cameraStyles.length >= 32);
    assert.ok(mcpStyleList.data.activeStyle, "傳入 projectId 時應同時回傳 activeStyle");

    const mcpSetStyle = await callMcpTool<{
      activeStyle: {
        activeFilmLook: { id: string; name: string; mediumType?: string } | null;
        activeCameraStyles: Array<{ id: string; name: string }>;
      };
    }>("set_project_style", {
      projectId,
      filmLookId: "anime_highbudget_dark",
      cameraStyleIds: ["rack_focus", "dirty_ots_dialogue"],
      customDirectorNote: "暗夜竹林銳利線稿與刀光粒子反差",
    });
    assert.equal(mcpSetStyle.isError, false, "MCP set_project_style 應成功");
    assert.equal(mcpSetStyle.data.activeStyle.activeFilmLook?.id, "anime_highbudget_dark");
    assert.equal(mcpSetStyle.data.activeStyle.activeFilmLook?.mediumType, "anime_2d");
    assert.equal(mcpSetStyle.data.activeStyle.activeCameraStyles[0]?.id, "rack_focus");
    assert.equal(mcpSetStyle.data.activeStyle.activeCameraStyles[1]?.id, "dirty_ots_dialogue");

    const mcpProjState = await callMcpTool<{
      activeStyle?: {
        activeFilmLook?: { id: string } | null;
        activeCameraStyles?: Array<{ id: string }>;
      };
    }>("get_project_state", { projectId });
    assert.equal(mcpProjState.isError, false);
    assert.equal(
      mcpProjState.data.activeStyle?.activeFilmLook?.id,
      "anime_highbudget_dark",
      "MCP get_project_state 應自動透出鎖定動漫風格"
    );

    const mcpIdeaBundleWithStyle = await callMcpTool<{
      activeStyle?: {
        activeFilmLook?: { id: string } | null;
        activeCameraStyles?: Array<{ id: string }>;
      };
    }>("get_idea_bundle", { projectId, ideaId: mcpIdeaId });
    assert.equal(mcpIdeaBundleWithStyle.isError, false);
    assert.equal(
      mcpIdeaBundleWithStyle.data.activeStyle?.activeFilmLook?.id,
      "anime_highbudget_dark",
      "MCP get_idea_bundle 應自動透出鎖定動漫風格"
    );

    // 驗證 IdeaContextCompiler 確實將鎖定動漫風格、媒介覆蓋與鏡頭語言注入至雙引擎編譯上下文（Stage 3 與 Stage 4）
    const verifyEventBus = new StudioEventBus();
    const verifyIdeaStore = new IdeaStore(store, verifyEventBus);
    const verifyCompiler = new IdeaContextCompiler(store, verifyIdeaStore);
    const mcpIdeaMeta = await verifyIdeaStore.getIdeaMeta(projectId, mcpIdeaId);

    const stage3Compiled = await verifyCompiler.compileStagePrompt(
      projectId,
      mcpIdeaMeta,
      "storyboard",
      "場次01：暗夜竹林中 C01 緩緩按劍逼問 C02。",
      mcpIdeaMeta.stageParams
    );
    assert.ok(
      stage3Compiled.promptText.includes("【導演已鎖定之電影視覺風格與鏡頭語言基準"),
      "Stage 3 編譯上下文必須包含鎖定風格區塊標題"
    );
    assert.ok(
      stage3Compiled.promptText.includes("暗夜高幀劇場版 2D 動漫") &&
        stage3Compiled.promptText.includes("【渲染媒介強制切換：2D 動漫"),
      "Stage 3 編譯上下文必須注入 2D 動漫風格名稱並自動啟動動漫媒介覆蓋規則"
    );
    assert.ok(
      stage3Compiled.promptText.includes("前後景抽焦移焦") &&
        stage3Compiled.promptText.includes("過肩髒前景對峙") &&
        stage3Compiled.promptText.includes("心理體感與情緒效果") &&
        stage3Compiled.promptText.includes("英文光學運鏡參考"),
      "Stage 3 編譯上下文必須注入鎖定鏡頭語言、體感與雙語光學參考"
    );

    const sbVerForStyle = await verifyIdeaStore.getStageVersion<StoryboardPayload>(
      projectId,
      mcpIdeaId,
      "storyboard"
    );
    assert.ok(sbVerForStyle && sbVerForStyle.data.clips.length > 0);
    const targetClipForStyle = sbVerForStyle.data.clips[0];
    const targetShotsForStyle = sbVerForStyle.data.shots.filter(
      (s) => s.clipId === targetClipForStyle.clipId
    );
    const stage4Compiled = await verifyCompiler.compileClipPromptContext(
      projectId,
      mcpIdeaMeta,
      sbVerForStyle.data,
      targetClipForStyle,
      targetShotsForStyle,
      null,
      "renoise"
    );
    assert.ok(
      stage4Compiled.promptText.includes("【導演已鎖定之電影視覺風格與鏡頭語言基準") &&
        stage4Compiled.promptText.includes("暗夜高幀劇場版 2D 動漫") &&
        stage4Compiled.promptText.includes("【渲染媒介強制切換：2D 動漫") &&
        stage4Compiled.promptText.includes("前後景抽焦移焦") &&
        stage4Compiled.promptText.includes("過肩髒前景對峙"),
      "Stage 4 單 Clip 編譯上下文必須同樣注入動漫風格、媒介覆蓋與鎖定鏡頭語言"
    );
    console.log(
      "[E2E] 16/20 MCP list_style_presets/set_project_style ＋ IdeaContextCompiler 雙引擎全鏈路注入驗證通過"
    );

    // === Phase 5 進階製片三件套端對端驗收（17/20 - 19/20，全程 PROVIDER_MODE=mock 零扣費）===
    const unwrapObj = <T>(raw: unknown, key: string): T => {
      if (raw && typeof raw === "object" && key in (raw as Record<string, unknown>)) {
        const inner = (raw as Record<string, unknown>)[key];
        if (inner && typeof inner === "object") return inner as T;
      }
      return raw as T;
    };
    const unwrapArr = <T>(raw: unknown, key: string): T[] => {
      if (Array.isArray(raw)) return raw as T[];
      if (raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>)[key])) {
        return (raw as Record<string, unknown>)[key] as T[];
      }
      return [];
    };

    // 17. 分鏡視覺首幀牆：自選 16:9 與 9:16 報價、生成、多版本切換選圖、鋪上畫布、MCP generate_shot_keyframes (含 dryRun:true)
    const kfBundle0 = (await fetch(`${address}/api/projects/${projectId}/ideas/${mcpIdeaId}`).then(
      (r) => r.json()
    )) as {
      stages: {
        storyboard: {
          data: {
            shots: Array<{ shotId: string; shotNumber: string }>;
          };
        };
      };
    };
    const kfShot1 = kfBundle0.stages.storyboard.data.shots[0];
    const kfShot2 = kfBundle0.stages.storyboard.data.shots[1];
    assert.ok(kfShot1 && kfShot2, "Phase 5 首幀測試需要至少 2 個分鏡");

    const kfQuoteRes = await fetch(
      `${address}/api/projects/${projectId}/ideas/${mcpIdeaId}/keyframes/quote`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shotIds: [kfShot1.shotId, kfShot2.shotId],
          aspectRatio: "16:9",
          provider: "renoise",
          resolution: "1k",
          includeMatchedRefs: true,
        }),
      }
    );
    assert.equal(kfQuoteRes.status, 200, "16:9 首幀免費報價應回傳 200");
    const kfQuote = unwrapObj<{
      aspectRatio: string;
      provider: string;
      items: Array<{ shotId: string; compiledPrompt: string; aspectRatio: string }>;
    }>(await kfQuoteRes.json(), "quote");
    assert.equal(kfQuote.aspectRatio, "16:9");
    assert.equal(kfQuote.items.length, 2);
    assert.ok(kfQuote.items[0].compiledPrompt.length > 0, "應編譯出含導演風格之首幀提示詞");

    const kfGen169Res = await fetch(
      `${address}/api/projects/${projectId}/ideas/${mcpIdeaId}/keyframes/generate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shotIds: [kfShot1.shotId, kfShot2.shotId],
          aspectRatio: "16:9",
          provider: "renoise",
          resolution: "1k",
          includeMatchedRefs: true,
        }),
      }
    );
    assert.equal(kfGen169Res.status, 200, "16:9 首幀生成（MOCK）應回傳 200");
    const kfGen169 = (await kfGen169Res.json()) as {
      generated: Array<{
        shotId: string;
        shotNumber: string;
        keyframe: { keyframeId: string; aspectRatio: string; httpUrl: string };
      }>;
      ideaRevision: number;
    };
    assert.equal(kfGen169.generated.length, 2);
    assert.equal(kfGen169.generated[0].keyframe.aspectRatio, "16:9");
    const kf1Take1Id = kfGen169.generated[0].keyframe.keyframeId;
    const kf1ImgRes = await fetch(`${address}${kfGen169.generated[0].keyframe.httpUrl}`);
    assert.equal(kf1ImgRes.status, 200, "16:9 首幀產出圖檔必須可經 HTTP 讀取");
    assert.ok((await kf1ImgRes.arrayBuffer()).byteLength > 0, "16:9 首幀圖檔大小必須 > 0");

    // 同一鏡再生成 9:16 豎屏版本以驗證自選畫幅與多版本並存
    const kfGen916Res = await fetch(
      `${address}/api/projects/${projectId}/ideas/${mcpIdeaId}/keyframes/generate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shotIds: [kfShot1.shotId],
          aspectRatio: "9:16",
          provider: "venice",
          resolution: "1k",
          includeMatchedRefs: true,
        }),
      }
    );
    assert.equal(kfGen916Res.status, 200, "9:16 首幀生成（MOCK）應回傳 200");
    const kfGen916 = (await kfGen916Res.json()) as {
      generated: Array<{
        shotId: string;
        keyframe: { keyframeId: string; aspectRatio: string; httpUrl: string };
      }>;
    };
    assert.equal(kfGen916.generated.length, 1);
    assert.equal(kfGen916.generated[0].keyframe.aspectRatio, "9:16");
    assert.notEqual(kfGen916.generated[0].keyframe.keyframeId, kf1Take1Id);
    const kf916ImgRes = await fetch(`${address}${kfGen916.generated[0].keyframe.httpUrl}`);
    assert.equal(kf916ImgRes.status, 200);
    assert.ok((await kf916ImgRes.arrayBuffer()).byteLength > 0);

    // 切換選定首幀回 v1 (16:9)
    const kfSelectRes = await fetch(
      `${address}/api/projects/${projectId}/ideas/${mcpIdeaId}/shots/${encodeURIComponent(
        kfShot1.shotId
      )}/keyframe-select`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keyframeId: kf1Take1Id }),
      }
    );
    assert.equal(kfSelectRes.status, 200, "切換選圖應回傳 200");
    const kfSelectBody = (await kfSelectRes.json()) as {
      shotId: string;
      selectedKeyframeId: string;
      ideaRevision: number;
    };
    assert.equal(kfSelectBody.selectedKeyframeId, kf1Take1Id);

    const kfBundleAfter = (await fetch(
      `${address}/api/projects/${projectId}/ideas/${mcpIdeaId}`
    ).then((r) => r.json())) as {
      stages: {
        storyboard: {
          data: {
            shots: Array<{
              shotId: string;
              selectedKeyframeId?: string;
              keyframes: Array<{ keyframeId: string; aspectRatio: string }>;
            }>;
          };
        };
      };
    };
    const updatedShot1 = kfBundleAfter.stages.storyboard.data.shots.find(
      (s) => s.shotId === kfShot1.shotId
    );
    assert.ok(updatedShot1, "應能從最新分鏡表查回該鏡資料");
    assert.ok(updatedShot1.keyframes.length >= 2, "該鏡應保留至少 2 版首幀歷史");
    assert.equal(updatedShot1.selectedKeyframeId, kf1Take1Id, "選定首幀應切換回 16:9 版本");

    // 鋪上畫布（驗證建立 01·AST 首幀節點）
    const canvasBeforeKf = (await fetch(`${address}/api/projects/${projectId}/canvas`).then((r) =>
      r.json()
    )) as { revision: number };
    const kfToCanvasRes = await fetch(
      `${address}/api/projects/${projectId}/ideas/${mcpIdeaId}/keyframes/to-canvas`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: canvasBeforeKf.revision,
          shotIds: [kfShot1.shotId, kfShot2.shotId],
          updatedBy: "e2e-keyframes",
        }),
      }
    );
    assert.equal(kfToCanvasRes.status, 200, "首幀鋪上畫布應回傳 200");
    const kfToCanvas = (await kfToCanvasRes.json()) as {
      canvas: {
        nodes: Array<{ id: string; type: string; data: { mediaType?: string; httpUrl?: string } }>;
      };
      createdNodeIds: string[];
    };
    assert.ok(kfToCanvas.createdNodeIds.length >= 2, "應為選定首幀建立至少 2 個 01·AST 節點");
    for (const cid of kfToCanvas.createdNodeIds) {
      const createdNode = kfToCanvas.canvas.nodes.find((n) => n.id === cid);
      assert.ok(createdNode, "首幀鋪上畫布節點必須存在於最新畫布");
      assert.equal(createdNode.type, "asset", "首幀鋪上畫布必須為 asset 節點");
      assert.equal(createdNode.data.mediaType, "image");
      assert.ok(createdNode.data.httpUrl, "首幀資產節點必須含有效 httpUrl");
    }

    // MCP generate_shot_keyframes（dryRun: true 免費報價 ＋ dryRun: false 生成）
    const mcpKfQuote = await callMcpTool<{
      dryRun: boolean;
      aspectRatio: string;
      items: Array<{ shotId: string }>;
    }>("generate_shot_keyframes", {
      projectId,
      ideaId: mcpIdeaId,
      shotIds: [kfShot2.shotId],
      aspectRatio: "9:16",
      provider: "renoise",
      dryRun: true,
    });
    assert.equal(mcpKfQuote.isError, false, "MCP generate_shot_keyframes (dryRun:true) 應成功");
    assert.equal(mcpKfQuote.data.dryRun, true);
    assert.equal(mcpKfQuote.data.aspectRatio, "9:16");
    assert.equal(mcpKfQuote.data.items.length, 1);

    const mcpKfGen = await callMcpTool<{
      dryRun: boolean;
      generated: Array<{ shotId: string; keyframe: { aspectRatio: string; httpUrl: string } }>;
    }>("generate_shot_keyframes", {
      projectId,
      ideaId: mcpIdeaId,
      shotIds: [kfShot2.shotId],
      aspectRatio: "9:16",
      provider: "renoise",
      dryRun: false,
    });
    assert.equal(mcpKfGen.isError, false, "MCP generate_shot_keyframes (dryRun:false) 應成功");
    assert.equal(mcpKfGen.data.dryRun, false);
    assert.equal(mcpKfGen.data.generated.length, 1);
    assert.equal(mcpKfGen.data.generated[0].keyframe.aspectRatio, "9:16");
    console.log(
      "[E2E] 17/20 分鏡首幀牆（16:9 & 9:16 報價/生成/切換選圖/鋪上畫布/MCP generate_shot_keyframes）通過"
    );

    // 18. FFmpeg 單集串片（2 段真實 mock 影片測 fade_black 與 crossfade、HTTP 200 讀取、列出與刪除、MCP 工具）
    // 產出第 2 段真實 Mock 影片 Take 以確保至少有 2 段可串片
    const secondRunRes = (await fetch(
      `${address}/api/projects/${projectId}/nodes/${encodeURIComponent(vidNodeId)}/run`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          autoApproveFromUi: true,
          requestedBy: "e2e-assembly",
          note: "Phase 5 串片第二段測試影片",
        }),
      }
    ).then((r) => r.json())) as { job?: { jobId: string } };
    const secondJobId = secondRunRes.job?.jobId;
    assert.ok(secondJobId, "第 2 段 mock 影片任務應順利提交");
    let secondJobStatus = "QUEUED";
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 400));
      const j = (await fetch(
        `${address}/api/projects/${projectId}/jobs/${encodeURIComponent(secondJobId)}`
      ).then((r) => r.json())) as { status: string };
      secondJobStatus = j.status;
      if (secondJobStatus === "SUCCEEDED" || secondJobStatus === "FAILED") break;
    }
    assert.equal(secondJobStatus, "SUCCEEDED", "第 2 段 mock 影片任務應落盤成功");

    const takesForAssembly = (await fetch(
      `${address}/api/projects/${projectId}/takes?episodeId=all`
    ).then((r) => r.json())) as {
      takes: Array<{
        episodeId: string;
        nodeId: string;
        take: { takeId: string; mediaType: string };
      }>;
    };
    const videoTakes = takesForAssembly.takes.filter((t) => t.take.mediaType === "video");
    assert.ok(videoTakes.length >= 2, `單集串片至少需 2 段影片 take，實際為 ${videoTakes.length}`);
    const assemblyClipInputs = [
      {
        nodeId: videoTakes[0].nodeId,
        takeId: videoTakes[0].take.takeId,
        episodeId: videoTakes[0].episodeId,
        label: "Clip 01",
      },
      {
        nodeId: videoTakes[1].nodeId,
        takeId: videoTakes[1].take.takeId,
        episodeId: videoTakes[1].episodeId,
        label: "Clip 02",
      },
    ];

    // 18a. REST POST /assemblies（fade_black）
    const asmFadeRes = await fetch(`${address}/api/projects/${projectId}/assemblies`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "EP01 黑場淡入淡出成片",
        clips: assemblyClipInputs,
        transition: "fade_black",
        transitionSec: 0.35,
        targetAspectRatio: "16:9",
        targetResolution: "720p",
      }),
    });
    assert.ok(
      asmFadeRes.status === 200 || asmFadeRes.status === 201,
      `fade_black 串片應成功，實際狀態 ${asmFadeRes.status}`
    );
    const asmFade = unwrapObj<{
      assemblyId: string;
      clipCount: number;
      transition: string;
      sizeBytes: number;
      httpUrl: string;
      posterUrl?: string;
    }>(await asmFadeRes.json(), "assembly");
    assert.ok(asmFade.assemblyId);
    assert.equal(asmFade.clipCount, 2);
    assert.equal(asmFade.transition, "fade_black");
    assert.ok(asmFade.sizeBytes > 0, "產出成片大小必須 > 0");

    const asmFadeMp4Res = await fetch(`${address}${asmFade.httpUrl}`);
    assert.equal(asmFadeMp4Res.status, 200, "fade_black 串片 MP4 必須回傳 HTTP 200");
    assert.ok((await asmFadeMp4Res.arrayBuffer()).byteLength > 0, "fade_black MP4 必須可讀且非空");
    if (asmFade.posterUrl) {
      const posterRes = await fetch(`${address}${asmFade.posterUrl}`);
      assert.equal(posterRes.status, 200, "串片封面海報應可讀");
      assert.ok((await posterRes.arrayBuffer()).byteLength > 0);
    }

    // 18b. MCP assemble_episode_video（crossfade）
    const mcpAsmCross = await callMcpTool<{
      assembly: {
        assemblyId: string;
        clipCount: number;
        transition: string;
        sizeBytes: number;
        httpUrl: string;
      };
    }>("assemble_episode_video", {
      projectId,
      title: "EP01 MCP 疊化成片",
      clips: assemblyClipInputs,
      transition: "crossfade",
      transitionSec: 0.3,
      targetAspectRatio: "match_first",
      targetResolution: "match_first",
    });
    assert.equal(mcpAsmCross.isError, false, "MCP assemble_episode_video (crossfade) 應成功");
    const asmCross = mcpAsmCross.data.assembly;
    assert.ok(asmCross.assemblyId);
    assert.equal(asmCross.clipCount, 2);
    assert.equal(asmCross.transition, "crossfade");
    assert.ok(asmCross.sizeBytes > 0);
    const asmCrossMp4Res = await fetch(`${address}${asmCross.httpUrl}`);
    assert.equal(asmCrossMp4Res.status, 200, "crossfade 串片 MP4 必須回傳 HTTP 200");
    assert.ok((await asmCrossMp4Res.arrayBuffer()).byteLength > 0);

    // 18c. 列出（REST ＋ MCP list_episode_assemblies）與刪除（REST DELETE）
    const restAsmList = unwrapArr<{ assemblyId: string }>(
      await fetch(`${address}/api/projects/${projectId}/assemblies`).then((r) => r.json()),
      "assemblies"
    );
    assert.ok(restAsmList.some((a) => a.assemblyId === asmFade.assemblyId));
    assert.ok(restAsmList.some((a) => a.assemblyId === asmCross.assemblyId));

    const mcpAsmList = await callMcpTool<{
      assemblies: Array<{ assemblyId: string }>;
      total: number;
    }>("list_episode_assemblies", { projectId });
    assert.equal(mcpAsmList.isError, false, "MCP list_episode_assemblies 應成功");
    assert.ok(mcpAsmList.data.assemblies.length >= 2);
    assert.ok(mcpAsmList.data.assemblies.some((a) => a.assemblyId === asmCross.assemblyId));

    const delAsmRes = await fetch(
      `${address}/api/projects/${projectId}/assemblies/${encodeURIComponent(asmFade.assemblyId)}`,
      { method: "DELETE" }
    );
    assert.equal(delAsmRes.status, 200, "刪除單集成片應回傳 200");
    const remainingAsms = unwrapArr<{ assemblyId: string }>(await delAsmRes.json(), "assemblies");
    assert.ok(
      !remainingAsms.some((a) => a.assemblyId === asmFade.assemblyId),
      "已刪除之成片不應再出現於清單"
    );
    assert.ok(
      remainingAsms.some((a) => a.assemblyId === asmCross.assemblyId),
      "未刪除之成片應持續保留"
    );
    console.log(
      "[E2E] 18/20 FFmpeg 零扣費單集串片（fade_black & crossfade、MP4 HTTP 200、列出/刪除、MCP 工具）通過"
    );

    // 19. Renoise subjects 查詢與建立、雙庫混選（Renoise Subject ＋ VPS 本地資產）3:4 合圖報價/生成/入庫/上畫布、MCP 工具
    const subjectsGetRes = await fetch(`${address}/api/renoise/subjects?limit=99`);
    assert.equal(subjectsGetRes.status, 200, "GET /api/renoise/subjects（含超額 limit 自動夾限 <=20）應回傳 200");
    const subjectItems = unwrapArr<{
      ref: string;
      kind: string;
      name: string;
      photos: string[];
    }>(await subjectsGetRes.json(), "items");
    assert.ok(subjectItems.length >= 2, "MOCK 模式下應至少提供 2 筆 Renoise 角色／道具測試項目");
    const firstSubject = subjectItems[0];
    assert.ok(firstSubject, "應至少存在 1 筆 Renoise 測試項目");

    // 安全防線：非法 materialRef（格式不符回 400；含編碼路徑穿越回 400 或 404，絕不放行）
    const badFormatThumbRes = await fetch(
      `${address}/api/renoise/material-thumb/material:0invalid_ref`
    );
    assert.equal(badFormatThumbRes.status, 400, "非法格式 materialRef 必須被嚴格正則攔截回 400");
    const badTraversalThumbRes = await fetch(
      `${address}/api/renoise/material-thumb/${encodeURIComponent("../etc/passwd")}`
    );
    assert.ok(
      badTraversalThumbRes.status === 400 || badTraversalThumbRes.status === 404,
      `路徑穿越 materialRef 必須被攔截（400/404），實際狀態 ${badTraversalThumbRes.status}`
    );

    // 建立自訂 Renoise Subject
    const createSubRes = await fetch(`${address}/api/renoise/subjects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subjects: [
          {
            kind: "character",
            name: "E2E 雲端青衫俠客",
            description: "粗麻青衫配木簪，暗夜寫實質感",
            photos: ["material:990001"],
          },
        ],
      }),
    });
    assert.ok(
      createSubRes.status === 200 || createSubRes.status === 201,
      `POST /api/renoise/subjects 應成功，實際狀態 ${createSubRes.status}`
    );

    // 產出一張真實本地道具圖並匯入 VPS 專案資產庫供雙庫混選
    const localPropPng = path.join(tmpData, "e2e_prop_umbrella.png");
    await runMediaTool(config.ffmpegPath, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x2a2a30:s=360x480:d=1",
      "-frames:v",
      "1",
      localPropPng,
    ]);
    const importedProp = (await fetch(`${address}/api/projects/${projectId}/assets/import-path`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourcePath: localPropPng,
        label: "本機復古油燈道具",
        assetRole: "prop",
        assetCode: "P09",
        addToCanvas: false,
      }),
    }).then((r) => r.json())) as { asset: { assetId: string } };
    const localAssetId = importedProp.asset.assetId;
    assert.ok(localAssetId, "應取得本地資產 assetId");

    const compositeSlots = [
      {
        slotRole: "character" as const,
        source: "renoise_subject" as const,
        label: firstSubject.name,
        renoiseSubjectRef: firstSubject.ref,
        ...(firstSubject.photos[0] ? { renoiseMaterialId: firstSubject.photos[0] } : {}),
      },
      {
        slotRole: "prop" as const,
        source: "vps_asset" as const,
        label: "本機復古油燈道具",
        localAssetId,
      },
    ];

    // 19a. 3:4 合圖免費報價
    const compQuoteRes = await fetch(
      `${address}/api/projects/${projectId}/production/composite/quote`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slots: compositeSlots,
          aspectRatio: "3:4",
          provider: "renoise",
          resolution: "1k",
          prompt: "角色手持復古油燈全身定妝，純素暗灰棚拍背景，細節清晰",
        }),
      }
    );
    assert.equal(compQuoteRes.status, 200, "3:4 合圖報價應回傳 200");
    const compQuote = unwrapObj<{ aspectRatio: string; slotCount: number }>(
      await compQuoteRes.json(),
      "quote"
    );
    assert.equal(compQuote.aspectRatio, "3:4");
    assert.equal(compQuote.slotCount, 2);

    // 19b. 3:4 雙庫合圖正式生成（含入庫 manifest ＋ 上畫布 ＋ 同步註冊 Renoise）
    const compRunRes = await fetch(
      `${address}/api/projects/${projectId}/production/composite/run`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slots: compositeSlots,
          aspectRatio: "3:4",
          provider: "renoise",
          resolution: "1k",
          prompt: "角色手持復古油燈全身定妝，純素暗灰棚拍背景，細節清晰",
          outputName: "E2E 角色持燈合圖定妝",
          saveAssetRole: "character",
          addToCanvas: true,
          renoiseSubjectAction: "create",
          renoiseSubjectKind: "character",
          renoiseSubjectDescription: "E2E 雙庫合圖同步建檔測試",
        }),
      }
    );
    assert.ok(
      compRunRes.status === 200 || compRunRes.status === 201,
      `3:4 合圖生成應成功，實際狀態 ${compRunRes.status}`
    );
    const compRunBody = (await compRunRes.json()) as {
      composite: {
        compositeId: string;
        aspectRatio: string;
        assetId: string;
        httpUrl: string;
        canvasNodeId?: string;
      };
      asset: { assetId: string; assetCode?: string };
      canvas?: { nodes: Array<{ id: string }> };
    };
    assert.equal(compRunBody.composite.aspectRatio, "3:4");
    assert.equal(compRunBody.composite.assetId, compRunBody.asset.assetId);
    assert.ok(compRunBody.composite.canvasNodeId, "addToCanvas=true 時應回傳新建 canvasNodeId");
    const compImgRes = await fetch(`${address}${compRunBody.composite.httpUrl}`);
    assert.equal(compImgRes.status, 200, "合圖產出圖檔必須可經 HTTP 200 讀取");
    assert.ok((await compImgRes.arrayBuffer()).byteLength > 0);

    // 驗證已自動寫入 manifest.assets、已上畫布、已寫入 composites 歷史清單
    const stateAfterComp = (await fetch(`${address}/api/projects/${projectId}/state`).then((r) =>
      r.json()
    )) as { manifest: { assets: Array<{ assetId: string }> } };
    assert.ok(
      stateAfterComp.manifest.assets.some((a) => a.assetId === compRunBody.asset.assetId),
      "合圖成品必須自動註冊回專案 manifest.assets"
    );
    const canvasAfterComp = (await fetch(`${address}/api/projects/${projectId}/canvas`).then((r) =>
      r.json()
    )) as { nodes: Array<{ id: string }> };
    assert.ok(
      canvasAfterComp.nodes.some((n) => n.id === compRunBody.composite.canvasNodeId),
      "合圖成品必須已掛載至專案畫布"
    );
    const compHistory = unwrapArr<{ compositeId: string }>(
      await fetch(`${address}/api/projects/${projectId}/production/composites`).then((r) =>
        r.json()
      ),
      "composites"
    );
    assert.ok(
      compHistory.some((c) => c.compositeId === compRunBody.composite.compositeId),
      "合圖歷史清單應包含本次紀錄"
    );

    // 19c. MCP list_renoise_subjects 與 composite_character_prop（dryRun:true + dryRun:false）
    const mcpSubList = await callMcpTool<{ items: Array<{ ref: string }> }>(
      "list_renoise_subjects",
      { kind: "character" }
    );
    assert.equal(mcpSubList.isError, false, "MCP list_renoise_subjects 應成功");
    assert.ok(Array.isArray(mcpSubList.data.items) && mcpSubList.data.items.length >= 1);

    const mcpCompInvalidArg = await callMcpTool<{
      error: { code: string; details?: { unknownKeys?: string[] } };
    }>("composite_character_prop", {
      projectId,
      slots: compositeSlots,
      prompt: "測試未宣告參數必須被拒絕",
      action: "update",
      dryRun: true,
    });
    assert.equal(
      mcpCompInvalidArg.isError,
      true,
      "MCP 傳入未宣告參數 action:'update' 必須報錯，絕不可靜默吞參"
    );
    assert.equal(mcpCompInvalidArg.data.error?.code, "VALIDATION_ERROR");
    assert.ok(
      mcpCompInvalidArg.data.error?.details?.unknownKeys?.includes("action"),
      "錯誤詳情應明確指出未識別欄位 action"
    );

    const mcpCompQuote = await callMcpTool<{
      dryRun: boolean;
      aspectRatio: string;
      slotCount: number;
    }>("composite_character_prop", {
      projectId,
      slots: compositeSlots,
      aspectRatio: "3:4",
      provider: "venice",
      prompt: "MCP 免費合圖報價測試",
      dryRun: true,
    });
    assert.equal(mcpCompQuote.isError, false, "MCP composite_character_prop (dryRun:true) 應成功");
    assert.equal(mcpCompQuote.data.dryRun, true);
    assert.equal(mcpCompQuote.data.aspectRatio, "3:4");
    assert.equal(mcpCompQuote.data.slotCount, 2);

    const mcpCompRun = await callMcpTool<{
      dryRun: boolean;
      composite: { compositeId: string; assetId: string; aspectRatio: string };
      asset: { assetId: string };
    }>("composite_character_prop", {
      projectId,
      slots: compositeSlots,
      aspectRatio: "3:4",
      provider: "venice",
      prompt: "MCP 雙庫合圖定妝測試",
      outputName: "MCP 合圖定妝角色",
      saveAssetRole: "character",
      addToCanvas: true,
      dryRun: false,
    });
    assert.equal(mcpCompRun.isError, false, "MCP composite_character_prop (dryRun:false) 應成功");
    assert.equal(mcpCompRun.data.dryRun, false);
    assert.equal(mcpCompRun.data.composite.aspectRatio, "3:4");
    assert.equal(mcpCompRun.data.composite.assetId, mcpCompRun.data.asset.assetId);
    console.log(
      "[E2E] 19/20 Renoise subjects、雙庫 3:4 合圖減負（報價/生成/入庫/上畫布）與 MCP 工具通過"
    );

    // 20. 零費用「前後兩鏡連戲預覽（Prev / Current / Next Continuity Strip）」與 Telegram 核准通知摘要驗證
    // 20a. 安全縮圖白名單過濾器、光影解析邊界與單點 "." 路徑防護單元驗證
    assert.equal(
      sanitizeSafeThumbUrl("/api/projects/p1/media/shot1_thumb.jpg", "p1"),
      "/api/projects/p1/media/shot1_thumb.jpg"
    );
    assert.equal(
      sanitizeSafeThumbUrl("https://cdn.example.com/frames/shot01.webp", "p1"),
      "https://cdn.example.com/frames/shot01.webp",
      "合法無帳密外部靜態點陣圖應放行"
    );
    for (const unsafeThumb of [
      "/api/projects/p1/media/take_1.mp4",
      "/api/projects/p1/media/take_1.mp%34",
      "/api/projects/p1/media/take_1.%6d%70%34",
      "/api/projects/other_proj/media/secret.png",
      "/api/projects/p1/media/raw_clip_no_ext",
      "/api/projects/p1/media/diagram.svg",
      "/api/projects/p1/events",
      "/api/projects/p1/media/../../.env",
      "/api/projects/p1/media/sub/%2e%2e/secret.png",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "file:///etc/passwd",
      "//evil.example/shot.png",
      "https://user:pass@example.com/shot.png",
      "https://cdn.example.com/xss.svg",
    ]) {
      assert.equal(
        sanitizeSafeThumbUrl(unsafeThumb, "p1"),
        undefined,
        `縮圖安全白名單必須攔截危險／跨案／非點陣圖網址：${unsafeThumb}`
      );
    }
    assert.equal(analyzeLighting("不要白天陽光，深夜暴雨月光照在青石板").timeOfDay, "night", "否定詞『不要白天』不可誤判成日景");
    assert.equal(analyzeLighting("no sunlight, midnight neon alley").timeOfDay, "night", "英文否定詞 no sunlight 不可誤判成日景");
    assert.equal(analyzeLighting("Bright sunny daytime courtyard with clear sunlight").timeOfDay, "day");
    assert.equal(analyzeLighting("地下室閃爍日光燈，潮濕牆面").timeOfDay, "unknown", "室內『日光燈』不可誤判成日景");
    assert.equal(analyzeLighting("晴朗夜空下孤燈微亮").timeOfDay, "night", "『晴朗夜空』必須辨識為夜景而非日景");
    assert.equal(analyzeLighting("無人的深夜街頭冷風吹過").timeOfDay, "night", "『無人的深夜』不可被否定詞誤刪");
    assert.equal(analyzeLighting("非常晴朗的白天庭院").timeOfDay, "day", "『非常晴朗的白天』不可被否定詞誤刪");
    assert.equal(analyzeLighting("黃昏夕陽殘陽映照屋瓦").timeOfDay, "golden_hour");
    assert.equal(analyzeLighting("陰雨濃霧籠罩山道").timeOfDay, "overcast");
    assert.equal(analyzeLighting("從白天慢慢過渡到深夜").timeOfDay, "unknown", "同時提及日夜時應回 unknown 不誤報");

    // 單點 "." 識別字路徑邊界防護
    assert.throws(() => store.getProjectDir("."), /無效的 projectId/);
    assert.throws(() => store.normalizeEpisodeId("."), /無效的 episodeId/);
    const dotEpRes = await fetch(`${address}/api/projects/${projectId}/canvas?episodeId=.`);
    assert.equal(dotEpRes.status, 400, "episodeId='.' 必須回傳 400 VALIDATION_ERROR");

    // 20b. 建立獨立 3 鏡測試子集（Shot 1 日景已成片 → Shot 2 夜景待審核 → Shot 3 日景尚未跑）
    const contEpCreated = (await fetch(`${address}/api/projects/${projectId}/episodes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "EP-Continuity-Test", copyAssetNodes: false }),
    }).then((r) => r.json())) as { episode: { episodeId: string }; canvas: { revision: number } };
    const contEpId = contEpCreated.episode.episodeId;

    const patchContRes = await fetch(
      `${address}/api/projects/${projectId}/canvas?episodeId=${encodeURIComponent(contEpId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: contEpCreated.canvas.revision,
          episodeId: contEpId,
          updatedBy: "e2e-continuity",
          upsertNodes: [
            {
              id: "cont_p1",
              type: "prompt",
              position: { x: 100, y: 100 },
              data: {
                label: "Shot 1 提示詞",
                content: "晴朗白天陽光灑落古宅庭院，青衫角色緩步走過石橋",
                sourceTag: "手動微調",
                shotIndex: 1,
                history: [],
              },
            },
            {
              id: "cont_v1",
              type: "video_gen",
              position: { x: 420, y: 100 },
              data: {
                label: "Shot 1 影片",
                provider: "venice",
                presetId: "venice.happywan_r2v",
                params: { duration: "5s", resolution: "480p", aspect_ratio: "21:9" },
              },
            },
            {
              id: "cont_p2",
              type: "prompt",
              position: { x: 100, y: 420 },
              data: {
                label: "Shot 2 提示詞",
                content: "深夜暴雨黑夜，冷藍月光照在屋簷滴水與青銅鈴上",
                sourceTag: "手動微調",
                shotIndex: 2,
                history: [],
              },
            },
            {
              id: "cont_v2",
              type: "video_gen",
              position: { x: 420, y: 420 },
              data: {
                label: "Shot 2 影片",
                provider: "venice",
                presetId: "venice.happywan_r2v",
                params: { duration: "5s", resolution: "480p", aspect_ratio: "21:9" },
              },
            },
            {
              id: "cont_p3",
              type: "prompt",
              position: { x: 100, y: 740 },
              data: {
                label: "Shot 3 提示詞",
                content: "正午烈日陽光下，主角推開庭院大門望向長街",
                sourceTag: "手動微調",
                shotIndex: 3,
                history: [],
              },
            },
            {
              id: "cont_v3",
              type: "video_gen",
              position: { x: 420, y: 740 },
              data: {
                label: "Shot 3 影片",
                provider: "venice",
                presetId: "venice.happywan_r2v",
                params: { duration: "5s", resolution: "480p", aspect_ratio: "21:9" },
              },
            },
          ],
          upsertEdges: [
            { id: "cont_e1", source: "cont_p1", target: "cont_v1", targetHandle: "prompt" },
            { id: "cont_e2", source: "cont_p2", target: "cont_v2", targetHandle: "prompt" },
            { id: "cont_e3", source: "cont_p3", target: "cont_v3", targetHandle: "prompt" },
          ],
        }),
      }
    );
    assert.equal(patchContRes.status, 200, "建立連戲測試 3 鏡畫布應成功");

    // 先執行並完成 Shot 1，使其擁有真實靜態縮圖 (take_1_thumb.jpg)
    const runShot1 = (await fetch(
      `${address}/api/projects/${projectId}/nodes/cont_v1/run`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ episodeId: contEpId, autoApproveFromUi: true, requestedBy: "e2e-cont" }),
      }
    ).then((r) => r.json())) as { job?: { jobId: string } };
    assert.ok(runShot1.job?.jobId);
    let shot1Status = "QUEUED";
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 300));
      const j = (await fetch(`${address}/api/projects/${projectId}/jobs/${runShot1.job.jobId}`).then((r) => r.json())) as { status: string };
      shot1Status = j.status;
      if (shot1Status === "SUCCEEDED" || shot1Status === "FAILED") break;
    }
    assert.equal(shot1Status, "SUCCEEDED", "Shot 1 Mock 生成應成功並產出縮圖");

    // 送出外部 Agent 請求執行 Shot 2 → 進入 AWAITING_APPROVAL（零扣費）
    const runShot2Res = await fetch(
      `${address}/api/projects/${projectId}/nodes/cont_v2/run`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ episodeId: contEpId, autoApproveFromUi: false, requestedBy: "e2e-agent" }),
      }
    );
    assert.equal(runShot2Res.status, 202, "外部 Agent 執行 Shot 2 應進入 202 待核准佇列");
    const runShot2Body = (await runShot2Res.json()) as {
      job: {
        jobId: string;
        continuityContext?: {
          source: string;
          lightingShiftWarning: boolean;
          prev?: { nodeId?: string; status: string; thumbUrl?: string; timeOfDay?: string; promptSummary: string } | null;
          current?: { nodeId?: string; status: string; timeOfDay?: string } | null;
          next?: { nodeId?: string; status: string; timeOfDay?: string; promptSummary: string } | null;
        };
      };
    };
    const contJobId = runShot2Body.job.jobId;
    assert.ok(runShot2Body.job.continuityContext, "202 回應應附帶 continuityContext");

    // 查詢 /state 與單筆 /jobs/:jobId 與 MCP get_job_status
    const contState = (await fetch(
      `${address}/api/projects/${projectId}/state?episodeId=${encodeURIComponent(contEpId)}`
    ).then((r) => r.json())) as {
      pendingApprovals: Array<JobRecord & { continuityContext?: JobContinuityContext }>;
    };
    const pendingShot2 = contState.pendingApprovals.find((j) => j.jobId === contJobId);
    assert.ok(pendingShot2?.continuityContext, "GET /state pendingApprovals 必須附帶 continuityContext");
    const cc = pendingShot2.continuityContext;
    assert.equal(cc.source, "replication");
    assert.equal(cc.prev?.nodeId, "cont_v1", "上一鏡必須指向 Shot 1 (cont_v1)");
    assert.equal(cc.prev?.status, "rendered", "已跑完之上一鏡狀態應為 rendered");
    assert.equal(cc.prev?.timeOfDay, "day", "上一鏡應辨識為日景");
    assert.ok(cc.prev?.thumbUrl && !cc.prev.thumbUrl.endsWith(".mp4"), "上一鏡必須帶靜態縮圖 URL（絕非 .mp4）");
    const prevThumbFetch = await fetch(`${address}${cc.prev.thumbUrl}`);
    assert.equal(prevThumbFetch.status, 200, "上一鏡縮圖必須可經 HTTP 200 讀取");
    assert.equal(cc.current?.nodeId, "cont_v2");
    assert.equal(cc.current?.timeOfDay, "night", "本鏡應辨識為夜景");
    assert.equal(cc.next?.nodeId, "cont_v3", "下一鏡必須指向 Shot 3 (cont_v3)");
    assert.equal(cc.next?.timeOfDay, "day", "下一鏡應辨識為日景");
    assert.equal(cc.lightingShiftWarning, true, "日景 ↔ 夜景相鄰切換必須觸發 lightingShiftWarning");

    const mcpJobStatus = await callMcpTool<{
      jobId: string;
      continuityContext?: { prev?: { nodeId?: string }; next?: { nodeId?: string }; lightingShiftWarning?: boolean };
    }>("get_job_status", { projectId, jobId: contJobId });
    assert.equal(mcpJobStatus.isError, false);
    assert.equal(mcpJobStatus.data.continuityContext?.prev?.nodeId, "cont_v1");
    assert.equal(mcpJobStatus.data.continuityContext?.next?.nodeId, "cont_v3");
    assert.equal(mcpJobStatus.data.continuityContext?.lightingShiftWarning, true);

    // 嚴格驗證：磁碟上 jobs/<jobId>.json 不可寫入 continuityContext（零污染持久化）
    const jobDiskPath = path.join(store.getProjectPaths(projectId).jobsRoot, `${contJobId}.json`);
    const persistedJobRaw = JSON.parse(await fs.readFile(jobDiskPath, "utf8")) as Record<
      string,
      unknown
    >;
    assert.equal(
      "continuityContext" in persistedJobRaw,
      false,
      "磁碟持久化 job JSON 絕不可被臨時 continuityContext 污染"
    );

    // 容錯驗證：即使磁碟舊檔被手動塞入無效 continuityContext，讀取端 getJob/listJobs 也應剝除且正常回傳
    await fs.writeFile(
      jobDiskPath,
      JSON.stringify({ ...persistedJobRaw, continuityContext: { corrupted: true } }, null, 2),
      "utf8"
    );
    const recoveredJob = await store.getJob(projectId, contJobId);
    assert.equal(
      recoveredJob.continuityContext,
      undefined,
      "getJob 讀取磁碟時應剝除任何殘留的 continuityContext"
    );
    await fs.writeFile(jobDiskPath, JSON.stringify(persistedJobRaw, null, 2), "utf8");

    // 20c. 驗證 Telegram 核准通知訊息包含前後鏡簡短摘要、日夜連戲提醒、無第四參數回退、總長控管與錯誤脫敏
    const notifierProbe = new TelegramNotifier(
      store,
      new StudioEventBus(),
      new IdeaStore(store, new StudioEventBus())
    );
    const tgMsg = notifierProbe.buildEventMessage(
      {
        type: "job.awaiting_approval",
        projectId,
        timestamp: new Date().toISOString(),
        payload: { job: pendingShot2 },
      },
      "連戲測試專案",
      "https://studio.example.test",
      cc
    );
    assert.ok(tgMsg && tgMsg.includes("◀ 上一鏡"), "Telegram 核准通知應含上一鏡摘要");
    assert.ok(tgMsg.includes("▶ 下一鏡"), "Telegram 核准通知應含下一鏡摘要");
    assert.ok(tgMsg.includes("連戲提醒"), "Telegram 核准通知在日夜切換時應含連戲提醒");
    assert.ok(formatApprovalContinuityLines(cc).length === 3);

    // 省略第 4 參數時應從 payload.job.continuityContext 回退讀取
    const tgFallbackMsg = notifierProbe.buildEventMessage(
      {
        type: "job.awaiting_approval",
        projectId,
        timestamp: new Date().toISOString(),
        payload: { job: pendingShot2 },
      },
      "連戲測試專案",
      "https://studio.example.test"
    );
    assert.ok(
      tgFallbackMsg && tgFallbackMsg.includes("◀ 上一鏡") && tgFallbackMsg.includes("▶ 下一鏡"),
      "省略 continuity 參數時應自動回退讀取 payload.job.continuityContext"
    );

    // 超長 tag/label 與 job.failed 錯誤路徑脫敏驗證
    const longLineMsg = notifierProbe.buildEventMessage(
      {
        type: "job.awaiting_approval",
        projectId,
        timestamp: new Date().toISOString(),
        payload: { job: pendingShot2 },
      },
      "P".repeat(200),
      "https://studio.example.test",
      {
        ...cc,
        prev: cc.prev
          ? { ...cc.prev, shotNumber: `SH_${"X".repeat(200)}\nINJECT`, lightingHint: "L".repeat(120) }
          : null,
      }
    );
    assert.ok(longLineMsg && longLineMsg.length <= 1800, "通知總長度必須嚴格控管 <= 1800 字元");
    assert.ok(longLineMsg.includes("👉 開啟審核：https://studio.example.test"), "截斷時必須保留末尾審核深層連結");
    assert.ok(!longLineMsg.includes("\nINJECT"), "tag 內換行字元必須被清理");

    const failedMsg = notifierProbe.buildEventMessage(
      {
        type: "job.failed",
        projectId,
        timestamp: new Date().toISOString(),
        payload: {
          job: {
            provider: "venice",
            modelId: "demo",
            error: `failed reading ${tmpData}/secret.txt Bearer SuperSecretTok99`,
          },
        },
      },
      "連戲測試專案",
      "https://studio.example.test"
    );
    assert.ok(
      failedMsg && !failedMsg.includes(tmpData) && !failedMsg.includes("SuperSecretTok99"),
      "job.failed 推播錯誤文字必須經脫敏過濾本機路徑與憑證"
    );

    // 20d. 驗證 Idea Evolution 分鏡來源（source: "storyboard"）硬斷言：跨畫布拉取相鄰 Clip 摘要與首幀縮圖
    const ideaCanvasNow = (await fetch(`${address}/api/projects/${projectId}/canvas`).then((r) =>
      r.json()
    )) as {
      nodes: Array<{
        id: string;
        type: string;
        data: { originMeta?: { ideaId?: string; clipId?: string } };
      }>;
    };
    const ideaVideoNode = ideaCanvasNow.nodes.find(
      (n) => n.type === "video_gen" && n.data.originMeta?.ideaId === mcpIdeaId
    );
    assert.ok(ideaVideoNode, "預設畫布必須存在由想法演變展開的 video_gen 節點（不可靜默跳過）");
    const ideaRunRes = await fetch(
      `${address}/api/projects/${projectId}/nodes/${encodeURIComponent(ideaVideoNode.id)}/run`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ autoApproveFromUi: false, requestedBy: "e2e-idea-cont" }),
      }
    );
    assert.equal(ideaRunRes.status, 202);
    const ideaRunBody = (await ideaRunRes.json()) as {
      job: { jobId: string; continuityContext?: JobContinuityContext };
    };
    const ideaCc = ideaRunBody.job.continuityContext;
    assert.ok(ideaCc, "想法演變待審核任務必須回傳 continuityContext");
    assert.equal(ideaCc.source, "storyboard", "來自想法演變之節點必須識別為 storyboard 連戲來源");
    assert.ok(ideaCc.current?.clipId, "current 必須標示對應 clipId");
    assert.ok(
      ideaCc.current?.thumbUrl && !ideaCc.current.thumbUrl.endsWith(".mp4"),
      "第 17 步已生成首幀之分鏡段應帶靜態首幀縮圖"
    );
    const ideaKfThumbFetch = await fetch(`${address}${ideaCc.current.thumbUrl}`);
    assert.equal(ideaKfThumbFetch.status, 200, "分鏡首幀縮圖必須可經 HTTP 200 讀取");
    assert.ok(
      ideaCc.next?.clipId && ideaCc.next.clipId !== ideaCc.current.clipId,
      "跨畫布相鄰下一段 Clip 必須被解析出來"
    );
    assert.ok(
      ideaCc.next.promptSummary.length > 0,
      "相鄰下一段 Clip 即使尚未展開畫布也必須附帶分鏡文字摘要"
    );

    // 20e. 驗證 canvas_chain 顯式連邊串接（含自環邊防護）與 MCP get_project_state 附掛 continuityContext
    const chainEpCreated = (await fetch(`${address}/api/projects/${projectId}/episodes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "EP-Chain-Test", copyAssetNodes: false }),
    }).then((r) => r.json())) as { episode: { episodeId: string }; canvas: { revision: number } };
    const chainEpId = chainEpCreated.episode.episodeId;

    const patchChainRes = await fetch(
      `${address}/api/projects/${projectId}/canvas?episodeId=${encodeURIComponent(chainEpId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: chainEpCreated.canvas.revision,
          episodeId: chainEpId,
          updatedBy: "e2e-chain",
          upsertNodes: [
            {
              id: "chain_p1",
              type: "prompt",
              position: { x: 40, y: 100 },
              data: {
                label: "前段詞",
                content: "正午陽光灑滿河岸碼頭",
                sourceTag: "手動微調",
                history: [],
              },
            },
            {
              id: "chain_v1",
              type: "video_gen",
              position: { x: 260, y: 100 },
              data: {
                label: "前段影片",
                provider: "venice",
                presetId: "venice.happywan_r2v",
                params: { duration: "5s", resolution: "480p", aspect_ratio: "21:9" },
              },
            },
            {
              id: "chain_res1",
              type: "result",
              position: { x: 480, y: 100 },
              data: { label: "前段版本櫃", selectedTakeId: null, takes: [] },
            },
            {
              id: "chain_ast_mat",
              type: "asset",
              position: { x: 640, y: 260 },
              data: {
                label: "雲端角色參考",
                assetRole: "character",
                mediaType: "image",
                filePath: "",
                httpUrl: "",
                externalRefs: { renoiseMaterialId: "material:990001" },
              },
            },
            {
              id: "chain_p2",
              type: "prompt",
              position: { x: 700, y: 100 },
              data: {
                label: "中段詞",
                content: "深夜黑夜燈火熄滅的河岸",
                sourceTag: "手動微調",
                history: [],
              },
            },
            {
              id: "chain_v2",
              type: "video_gen",
              position: { x: 920, y: 100 },
              data: {
                label: "中段影片",
                provider: "venice",
                presetId: "venice.happywan_r2v",
                params: { duration: "5s", resolution: "480p", aspect_ratio: "21:9" },
              },
            },
            {
              id: "chain_res2",
              type: "result",
              position: { x: 1140, y: 100 },
              data: { label: "中段版本櫃", selectedTakeId: null, takes: [] },
            },
            {
              id: "chain_p3",
              type: "prompt",
              position: { x: 1360, y: 100 },
              data: {
                label: "後段詞",
                content: "晴朗白天微風吹拂船帆",
                sourceTag: "手動微調",
                history: [],
              },
            },
            {
              id: "chain_v3",
              type: "video_gen",
              position: { x: 1580, y: 100 },
              data: {
                label: "後段影片",
                provider: "venice",
                presetId: "venice.happywan_r2v",
                params: { duration: "5s", resolution: "480p", aspect_ratio: "21:9" },
              },
            },
          ],
          upsertEdges: [
            { id: "ce_p1", source: "chain_p1", target: "chain_v1", targetHandle: "prompt" },
            { id: "ce_r1", source: "chain_v1", target: "chain_res1", targetHandle: "takes_in" },
            { id: "ce_link12", source: "chain_res1", target: "chain_v2", targetHandle: "first_frame" },
            { id: "ce_selfloop", source: "chain_v2", target: "chain_v2", targetHandle: "ref_images" },
            { id: "ce_mat_ref", source: "chain_ast_mat", target: "chain_v2", targetHandle: "ref_images" },
            { id: "ce_p2", source: "chain_p2", target: "chain_v2", targetHandle: "prompt" },
            { id: "ce_r2", source: "chain_v2", target: "chain_res2", targetHandle: "takes_in" },
            { id: "ce_link23", source: "chain_res2", target: "chain_v3", targetHandle: "first_frame" },
            { id: "ce_p3", source: "chain_p3", target: "chain_v3", targetHandle: "prompt" },
          ],
        }),
      }
    );
    assert.equal(patchChainRes.status, 200, "建立顯式串接鏈測試畫布應成功");

    const chainRun2Res = await fetch(
      `${address}/api/projects/${projectId}/nodes/chain_v2/run`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ episodeId: chainEpId, autoApproveFromUi: false, requestedBy: "e2e-chain" }),
      }
    );
    assert.equal(chainRun2Res.status, 202);
    const chainRun2Body = (await chainRun2Res.json()) as {
      job: { jobId: string; continuityContext?: JobContinuityContext };
    };
    const chainCc = chainRun2Body.job.continuityContext;
    assert.ok(chainCc);
    assert.equal(chainCc.source, "canvas_chain", "顯式串接鏈必須辨識為 canvas_chain");
    assert.equal(chainCc.prev?.nodeId, "chain_v1", "顯式上游必須為 chain_v1");
    assert.equal(chainCc.next?.nodeId, "chain_v3", "顯式下游必須為 chain_v3（且自環邊絕不可選中 chain_v2 自己）");
    assert.notEqual(chainCc.prev?.nodeId, "chain_v2");
    assert.notEqual(chainCc.next?.nodeId, "chain_v2");
    assert.equal(chainCc.lightingShiftWarning, true);
    assert.equal(
      chainCc.current?.thumbUrl,
      "/api/renoise/material-thumb/material%3A990001",
      "僅掛載 Renoise @material 的圖片節點應自動回退至免費縮圖代理"
    );
    const matThumbResp = await fetch(`${address}${chainCc.current?.thumbUrl}`);
    assert.equal(matThumbResp.status, 200, "Renoise @material 免費快取縮圖代理應回傳 HTTP 200");

    // 20f. 驗證 Renoise material-thumb 白名單防護與單點 "." 路徑段拒絕
    assert.equal(
      sanitizeSafeThumbUrl("/api/renoise/material-thumb/material%3A990001", projectId),
      "/api/renoise/material-thumb/material%3A990001"
    );
    assert.equal(
      sanitizeSafeThumbUrl("/api/renoise/material-thumb/990001", projectId),
      "/api/renoise/material-thumb/material%3A990001"
    );
    assert.equal(
      sanitizeSafeThumbUrl("/api/renoise/material-thumb/material:0invalid", projectId),
      undefined
    );
    assert.equal(
      sanitizeSafeThumbUrl("/api/renoise/material-thumb/..%2Fetc%2Fpasswd", projectId),
      undefined
    );
    assert.equal(
      sanitizeSafeThumbUrl("/api/renoise/material-thumb/material:990001?x=1", projectId),
      undefined
    );
    assert.equal(
      sanitizeSafeThumbUrl(`/api/renoise/material-thumb/material:${"9".repeat(20)}`, projectId),
      undefined,
      "超過 19 位的異常 materialId 必須被拒絕避免數字溢位"
    );
    const ideaStoreProbe = new IdeaStore(store, new StudioEventBus());
    for (const badId of [".", ". ", "CON", "abc\0def"]) {
      assert.throws(
        () => store.getProjectDir(badId),
        /無效的 projectId/,
        `getProjectDir 必須拒絕非法路徑段 (${JSON.stringify(badId)})`
      );
      if (badId.trim()) {
        assert.throws(
          () => store.normalizeEpisodeId(badId),
          /無效的 episodeId/,
          `normalizeEpisodeId 必須拒絕非法路徑段 (${JSON.stringify(badId)})`
        );
      }
      assert.throws(
        () => ideaStoreProbe.getIdeaDir(projectId, badId),
        /無效的 ideaId/,
        `getIdeaDir 必須拒絕非法路徑段 (${JSON.stringify(badId)})`
      );
      await assert.rejects(
        () => store.getAnalysis(projectId, badId),
        /無效的 analysisId/,
        `getAnalysis 必須拒絕非法路徑段 (${JSON.stringify(badId)})`
      );
      await assert.rejects(
        () => ideaStoreProbe.getProposal(projectId, mcpIdeaId, badId),
        /無效的 proposalId/,
        `getProposal 必須拒絕非法路徑段 (${JSON.stringify(badId)})`
      );
      await assert.rejects(
        () => ideaStoreProbe.getRun(projectId, mcpIdeaId, badId),
        /無效的 runId/,
        `getRun 必須拒絕非法路徑段 (${JSON.stringify(badId)})`
      );
    }

    // 20g. 驗證 approveJob 跨模式 mock→live 攔截（涵蓋 AWAITING_APPROVAL 與 FAILED）與 FAILED 重試重置／更新元資料
    const basePendingJob = await store.getJob(projectId, contJobId);
    const failedRetryJobId = `job_retry_${Date.now()}`;
    await store.saveJob({
      ...basePendingJob,
      jobId: failedRetryJobId,
      status: "FAILED",
      provider: "renoise",
      presetId: "renoise.stale_preset",
      modelId: "stale-old-model",
      providerMode: "mock",
      progressPct: 65,
      providerJobId: "stale_cloud_999",
      takeId: "take_stale",
      completedAt: "2026-01-01T00:00:00.000Z",
      error: "simulated previous failure",
    });

    const prevMode = store.config.providerMode;
    try {
      store.config.providerMode = "live";
      const blockedPendingRes = await fetch(
        `${address}/api/projects/${projectId}/jobs/${contJobId}/approve`,
        { method: "POST" }
      );
      assert.equal(
        blockedPendingRes.status,
        400,
        "AWAITING_APPROVAL 的 MOCK 任務在 LIVE 模式下必須被拒絕跨模式核准"
      );
      const blockedFailedRes = await fetch(
        `${address}/api/projects/${projectId}/jobs/${failedRetryJobId}/approve`,
        { method: "POST" }
      );
      assert.equal(
        blockedFailedRes.status,
        400,
        "FAILED 的 MOCK 任務在 LIVE 模式下必須被拒絕跨模式重試"
      );
    } finally {
      store.config.providerMode = prevMode;
    }

    const retryOkRes = await fetch(
      `${address}/api/projects/${projectId}/jobs/${failedRetryJobId}/approve`,
      { method: "POST" }
    );
    assert.equal(retryOkRes.status, 200, "同模式 FAILED 任務重試應成功核准");
    const retryOkBody = (await retryOkRes.json()) as { job: JobRecord };
    assert.equal(retryOkBody.job.status, "QUEUED");
    assert.equal(
      retryOkBody.job.provider,
      "venice",
      "FAILED 重試必須自當前畫布即時報價同步更新 provider"
    );
    assert.equal(
      retryOkBody.job.presetId,
      "venice.happywan_r2v",
      "FAILED 重試必須自當前畫布即時報價同步更新 presetId"
    );
    assert.notEqual(
      retryOkBody.job.modelId,
      "stale-old-model",
      "FAILED 重試不可殘留舊 modelId"
    );
    assert.equal(retryOkBody.job.progressPct, 0, "FAILED 重試必須重設 progressPct=0");
    assert.equal(retryOkBody.job.providerJobId, undefined, "FAILED 重試必須清除舊 providerJobId");
    assert.equal(retryOkBody.job.takeId, undefined, "FAILED 重試必須清除舊 takeId");
    assert.equal(retryOkBody.job.completedAt, undefined, "FAILED 重試必須清除舊 completedAt");
    assert.equal(retryOkBody.job.error, undefined, "FAILED 重試必須清除舊 error");

    let retryFinalStatus: JobRecord["status"] = retryOkBody.job.status;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 250));
      const j = (await fetch(
        `${address}/api/projects/${projectId}/jobs/${failedRetryJobId}`
      ).then((r) => r.json())) as JobRecord;
      retryFinalStatus = j.status;
      if (retryFinalStatus === "SUCCEEDED" || retryFinalStatus === "FAILED") break;
    }
    assert.equal(retryFinalStatus, "SUCCEEDED", `FAILED 重試任務應順利完成，實際：${retryFinalStatus}`);

    // 驗證 MCP get_project_state 的 pendingApprovals 同步附帶完整 continuityContext
    const mcpStateWithPending = await callMcpTool<{
      pendingApprovals: Array<JobRecord & { continuityContext?: JobContinuityContext }>;
    }>("get_project_state", { projectId });
    assert.equal(mcpStateWithPending.isError, false);
    const mcpFoundCont = mcpStateWithPending.data.pendingApprovals.find(
      (j) => j.jobId === contJobId
    );
    assert.ok(mcpFoundCont?.continuityContext, "MCP get_project_state pendingApprovals 必須附帶 continuityContext");
    assert.equal(mcpFoundCont.continuityContext.prev?.nodeId, "cont_v1");
    assert.equal(mcpFoundCont.continuityContext.next?.nodeId, "cont_v3");
    assert.equal(mcpFoundCont.continuityContext.lightingShiftWarning, true);
    const mcpFoundChain = mcpStateWithPending.data.pendingApprovals.find(
      (j) => j.jobId === chainRun2Body.job.jobId
    );
    assert.equal(mcpFoundChain?.continuityContext?.source, "canvas_chain");

    console.log(
      "[E2E] 20/21 前後兩鏡連戲預覽（白名單縮圖／日夜提醒／磁碟零污染／Telegram 鄰鏡與脫敏／storyboard／canvas_chain＋自環防護／MCP state）通過"
    );

    // === 21. 全自動分鏡運鏡基準卡（06·CAM）端對端驗證 ===
    // 21a. Stage 3 分鏡每鏡皆自動帶有合法 cameraStyleId
    const sbCamCheck = bundle3.stages.storyboard?.data;
    assert.ok(
      sbCamCheck?.shots && sbCamCheck.shots.length > 0,
      "Stage 3 分鏡必須存在且包含鏡次"
    );
    for (const s of sbCamCheck.shots) {
      assert.ok(
        s.cameraStyleId && s.cameraStyleId.length > 0,
        `${s.shotNumber} 必須帶有合法 cameraStyleId`
      );
    }

    // 21b. 驗證 Stage 4 編譯含 shotCameraBindings，且展開畫布後自動生成 camera_motion + camera_ref 邊
    const camExportedClip0 = bundle3.stages.prompts.data.clips[0] as {
      clipId: string;
      shotCameraBindings?: Array<{ shotNumber: string; cameraStyleId: string }>;
    };
    assert.ok(
      Array.isArray(camExportedClip0.shotCameraBindings) &&
        camExportedClip0.shotCameraBindings.length > 0,
      "Stage 4 編譯應保留 shotCameraBindings 供展開運鏡基準卡"
    );
    const canvasAfterIdeaExport = (await fetch(
      `${address}/api/projects/${projectId}/canvas`
    ).then((r) => r.json())) as {
      revision: number;
      nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>;
      edges: Array<{ id: string; source: string; target: string; targetHandle?: string }>;
    };
    const exportedCamNodes = canvasAfterIdeaExport.nodes.filter(
      (n) => n.type === "camera_motion"
    );
    assert.ok(
      exportedCamNodes.length >= camExportedClip0.shotCameraBindings.length,
      `展開畫布應自動產生對應分鏡運鏡基準卡，實際 ${exportedCamNodes.length}`
    );
    const exportedCamEdges = canvasAfterIdeaExport.edges.filter(
      (e) => e.targetHandle === "camera_ref"
    );
    assert.ok(exportedCamEdges.length >= exportedCamNodes.length, "每張運鏡基準卡應以 camera_ref 連入提示詞卡");

    // 21c. 驗證 jobRunner.quoteNode 完全忽略 camera_motion / camera_ref，絕不重複拼接進提示詞或污染參考圖
    const camPromptEdge = exportedCamEdges[0];
    const camTargetPromptId = camPromptEdge.target;
    const camTargetPromptNode = canvasAfterIdeaExport.nodes.find(
      (n) => n.id === camTargetPromptId && n.type === "prompt"
    );
    const camSourceNode = canvasAfterIdeaExport.nodes.find(
      (n) => n.id === camPromptEdge.source && n.type === "camera_motion"
    );
    const targetVideoEdge = canvasAfterIdeaExport.edges.find(
      (e) => e.source === camTargetPromptId && e.targetHandle === "prompt"
    );
    assert.ok(targetVideoEdge && camTargetPromptNode && camSourceNode, "提示詞卡應連向對應 video_gen 與 camera_motion");
    const camQuoteRes = (await fetch(
      `${address}/api/projects/${projectId}/nodes/${targetVideoEdge.target}/quote`,
      { method: "POST" }
    ).then((r) => r.json())) as { resolvedPrompt: string; warnings: string[] };
    assert.equal(
      camQuoteRes.resolvedPrompt,
      String(camTargetPromptNode.data.content || ""),
      "生片提示詞必須 100% 原樣等於 PromptNode，絕不可重複混入運鏡基準卡"
    );
    const camFeeling = String(camSourceNode.data.feelingEffect || "").trim();
    if (camFeeling) {
      assert.ok(
        !camQuoteRes.resolvedPrompt.includes(camFeeling),
        "生片提示詞不可被運鏡卡 feelingEffect 污染"
      );
    }

    // 21d. 直接測試 REST auto-camera-cards 對純文字多鏡提示詞的自動拆解、衝突攔截與共用運鏡卡防誤刪
    const manualMultiPrmId = "node_cam_manual_prm_21";
    const manualMultiPrm2Id = "node_cam_manual_prm_21b";
    const manualPatchRes = (await fetch(`${address}/api/projects/${projectId}/canvas`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        expectedRevision: canvasAfterIdeaExport.revision,
        upsertNodes: [
          {
            id: manualMultiPrmId,
            type: "prompt",
            position: { x: 600, y: 1200 },
            data: {
              label: "純文字多鏡測試",
              content:
                "10秒3镜硬切，暗夜悬疑。\n0-3秒（中全景）：低机位仰拍湿滑石阶。\n3-6秒（近景）：过肩脏前景对峙压低视线。\n6-10秒（特写）：缓慢前推直逼瞳孔。",
              sourceTag: "手動微調",
              history: [],
            },
          },
          {
            id: manualMultiPrm2Id,
            type: "prompt",
            position: { x: 600, y: 1600 },
            data: {
              label: "共用運鏡卡防護測試",
              content: "0-3秒：低角仰拍。",
              sourceTag: "手動微調",
              history: [],
            },
          },
        ],
      }),
    }).then((r) => r.json())) as { canvas: { revision: number } };

    // 過期 expectedRevision 必須回 409 REVISION_CONFLICT
    const staleAutoCamRes = await fetch(
      `${address}/api/projects/${projectId}/canvas/auto-camera-cards`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: Math.max(1, manualPatchRes.canvas.revision - 1),
          promptNodeId: manualMultiPrmId,
          replaceExisting: true,
        }),
      }
    );
    assert.equal(staleAutoCamRes.status, 409, "auto-camera-cards 過期版本必須回 409");

    const autoCamRes = await fetch(
      `${address}/api/projects/${projectId}/canvas/auto-camera-cards`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: manualPatchRes.canvas.revision,
          promptNodeId: manualMultiPrmId,
          replaceExisting: true,
        }),
      }
    );
    assert.equal(autoCamRes.status, 200, "auto-camera-cards 應成功回傳 200");
    const autoCamBody = (await autoCamRes.json()) as {
      revision: number;
      createdNodeIds: string[];
      createdEdgeIds: string[];
      segmentCount: number;
      matchedCount: number;
      canvas: { nodes: Array<{ id: string; type: string; data: { cameraStyleId?: string } }> };
    };
    assert.equal(autoCamBody.segmentCount, 3, "應精準拆出 3 個分鏡時間段");
    assert.equal(autoCamBody.createdNodeIds.length, 3, "應建立 3 張 camera_motion 運鏡基準卡");
    assert.equal(autoCamBody.createdEdgeIds.length, 3, "應建立 3 條 camera_ref 連線");
    const createdCams = autoCamBody.canvas.nodes.filter((n) =>
      autoCamBody.createdNodeIds.includes(n.id)
    );
    assert.equal(createdCams[0].data.cameraStyleId, "low_angle_tilt_up");
    assert.equal(createdCams[1].data.cameraStyleId, "dirty_ots_dialogue");
    assert.equal(createdCams[2].data.cameraStyleId, "slow_dolly_in");

    // 驗證將第 1 張運鏡卡同時連至第二顆 prompt 後，重建第一顆 prompt 不會誤刪共用卡
    const sharedCamId = autoCamBody.createdNodeIds[0];
    const shareRes = (await fetch(`${address}/api/projects/${projectId}/canvas`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        expectedRevision: autoCamBody.revision,
        upsertEdges: [
          {
            id: "edge_shared_cam_guard_test",
            source: sharedCamId,
            target: manualMultiPrm2Id,
            sourceHandle: "out",
            targetHandle: "camera_ref",
            data: { order: 1, label: "SH01" },
          },
        ],
      }),
    }).then((r) => r.json())) as { canvas: { revision: number } };

    const rebuildRes = (await fetch(
      `${address}/api/projects/${projectId}/canvas/auto-camera-cards`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: shareRes.canvas.revision,
          promptNodeId: manualMultiPrmId,
          replaceExisting: true,
        }),
      }
    ).then((r) => r.json())) as {
      revision: number;
      canvas: {
        nodes: Array<{ id: string }>;
        edges: Array<{ id: string; source: string; target: string }>;
      };
    };
    assert.ok(
      rebuildRes.canvas.nodes.some((n) => n.id === sharedCamId),
      "共用運鏡卡在另一顆 prompt 替換時絕不可被誤刪"
    );
    assert.ok(
      rebuildRes.canvas.edges.some((e) => e.id === "edge_shared_cam_guard_test"),
      "連往另一顆 prompt 的共用運鏡卡邊必須完好保留"
    );

    // 21e. 驗證 ReDoS 安全（20,000 字惡意空白行須於 500ms 內完成解析）
    const evilPromptRes = (await fetch(`${address}/api/projects/${projectId}/canvas`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        expectedRevision: rebuildRes.revision,
        upsertNodes: [
          {
            id: "node_redos_guard_prm",
            type: "prompt",
            position: { x: 600, y: 2300 },
            data: {
              label: "ReDoS Guard Test",
              content: `0${" ".repeat(19000)}x`,
              sourceTag: "測試",
              history: [],
            },
          },
        ],
      }),
    }).then((r) => r.json())) as { canvas: { revision: number } };
    const t0 = Date.now();
    const redosCheck = await fetch(
      `${address}/api/projects/${projectId}/canvas/auto-camera-cards`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: evilPromptRes.canvas.revision,
          promptNodeId: "node_redos_guard_prm",
        }),
      }
    );
    const elapsedMs = Date.now() - t0;
    assert.equal(redosCheck.status, 200);
    assert.ok(elapsedMs < 500, `parsePromptShotSegments 必須抗 ReDoS（實際耗時 ${elapsedMs}ms）`);

    // 21e2. 驗證純數量範圍（例：「2-3 个路人…」）不會誤判為時間段，且「第1镜」/ 長轉場可正確解析
    const falseRangeRes = (await fetch(`${address}/api/projects/${projectId}/canvas`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        expectedRevision: (
          (await fetch(`${address}/api/projects/${projectId}/canvas`).then((r) =>
            r.json()
          )) as { revision: number }
        ).revision,
        upsertNodes: [
          {
            id: "node_false_range_prm",
            type: "prompt",
            position: { x: 600, y: 2500 },
            data: {
              label: "False Range Guard",
              content: "2-3 个路人走过巷口。\n第2镜：固定机位。",
              sourceTag: "測試",
              history: [],
            },
          },
        ],
      }),
    }).then((r) => r.json())) as { canvas: { revision: number } };
    const falseRangeCam = (await fetch(
      `${address}/api/projects/${projectId}/canvas/auto-camera-cards`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: falseRangeRes.canvas.revision,
          promptNodeId: "node_false_range_prm",
          replaceExisting: true,
        }),
      }
    ).then((r) => r.json())) as { segmentCount: number };
    assert.equal(falseRangeCam.segmentCount, 1, "『2-3 个路人』不可誤判為分鏡時間段，應僅解析『第2镜』");

    // 21f. 驗證 MCP 推送多鏡提示詞時自動兜底補掛 06·CAM 運鏡卡
    const revBeforeMcpCam = (
      (await fetch(`${address}/api/projects/${projectId}/canvas`).then((r) =>
        r.json()
      )) as { revision: number }
    ).revision;
    const mcpAutoCam = await callMcpTool<{
      revision: number;
      attachedCameraNodeIds?: string[];
    }>("upsert_nodes", {
      projectId,
      expectedRevision: revBeforeMcpCam,
      nodes: [
        {
          id: "node_mcp_auto_cam_prm",
          type: "prompt",
          position: { x: 600, y: 1900 },
          data: {
            label: "MCP 自動運鏡卡測試",
            content: "8秒2镜硬切。\n0-4秒：180度弧线环绕主角。\n4-8秒：前后景抽焦移向门外。",
            sourceTag: "AI 代理改寫",
            history: [],
          },
        },
      ],
    });
    assert.equal(mcpAutoCam.isError, false);
    assert.equal(
      mcpAutoCam.data.attachedCameraNodeIds?.length,
      2,
      "MCP 收到多鏡提示詞應自動兜底掛載 2 張運鏡基準卡"
    );

    // 21g. 驗證 rejectJob 原子鎖保護（對非 AWAITING_APPROVAL 狀態應回 400）
    const rejErrRes = await fetch(
      `${address}/api/projects/${projectId}/jobs/${retryOkBody.job.jobId}/reject`,
      { method: "POST" }
    );
    assert.equal(rejErrRes.status, 400, "已完成的任務呼叫 reject 應回 400");

    // 21h. 驗證 v0.1.7：多格式中文分鏡解析（含「分镜1 [0-4s]：」、跳過「素材锁定：/统一守则：」、防「转场：」劫持）、
    //      非預設集數標注待改運鏡閉環（pendingPromptSync → get_project_state → upsert_nodes sync → restore-prompt-version）
    const epCamCreate = (await fetch(`${address}/api/projects/${projectId}/episodes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Test Cam Episode" }),
    }).then((r) => r.json())) as { episode: { episodeId: string }; revision: number };
    const camEpId = epCamCreate.episode.episodeId;

    const multiFmtPrompt = [
      "14秒三镜硬切测试。",
      "素材锁定：甲角色在左、乙角色在右，冷青自然光。",
      "分镜1 [0-4s]：35mm后斜侧平视中全景，缓推至院心停稳。甲角色跨入门槛。转场：硬切螺旋环绕。",
      "分镜2 [4-9s]：50mm正面微斜中近景，固定机位抗压。乙角色静止转身。转场：硬切高空斜坠。",
      "分镜3 [00:09-00:14]：24mm高斜俯拍全景，缓慢上拉稳住。两人对峙。",
      "统一守则：无字幕，无背景音乐。",
    ].join("\n");

    const epPrmSave = (await fetch(
      `${address}/api/projects/${projectId}/canvas?episodeId=${encodeURIComponent(camEpId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: 1,
          episodeId: camEpId,
          upsertNodes: [
            {
              id: "node_ep_cam_prm",
              type: "prompt",
              position: { x: 800, y: 200 },
              data: {
                label: "多格式分鏡測試",
                content: multiFmtPrompt,
                sourceTag: "AI 編導編譯",
                history: [],
              },
            },
          ],
        }),
      }
    ).then((r) => r.json())) as { canvas: { revision: number } };

    const epAutoCam = (await fetch(
      `${address}/api/projects/${projectId}/canvas/auto-camera-cards`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: epPrmSave.canvas.revision,
          episodeId: camEpId,
          promptNodeId: "node_ep_cam_prm",
          replaceExisting: true,
        }),
      }
    ).then((r) => r.json())) as {
      revision: number;
      segmentCount: number;
      canvas: {
        nodes: Array<{
          id: string;
          type: string;
          position: { x: number; y: number };
          data: {
            shotNumber?: string;
            cameraStyleId?: string;
            appliedCameraStyleId?: string;
            usedByShots?: string[];
            pendingPromptSync?: boolean;
            changeRequest?: Record<string, unknown>;
            content?: string;
            history?: Array<{
              version: number;
              reason?: string;
              cameraSnapshot?: Array<{
              cameraNodeId: string;
              cameraStyleId: string;
              label?: string;
            }>;
            }>;
          };
        }>;
      };
    };

    assert.equal(epAutoCam.segmentCount, 3, "必須完整解析 3 個中文／MM:SS 分鏡且忽略素材锁定／统一守则");
    const epCamNodes = epAutoCam.canvas.nodes.filter((n) => n.type === "camera_motion");
    assert.equal(epCamNodes.length, 3);
    const sh1 = epCamNodes.find((n) => n.data.shotNumber === "SH01");
    const sh2 = epCamNodes.find((n) => n.data.shotNumber === "SH02");
    const sh3 = epCamNodes.find((n) => n.data.shotNumber === "SH03");
    assert.equal(sh1?.data.cameraStyleId, "slow_dolly_in", "SH01 首句緩推不可被句尾『转场：硬切螺旋环绕』劫持");
    assert.equal(sh2?.data.cameraStyleId, "static_locked_breathing", "SH02 固定机位抗压不可被『转场：硬切高空斜坠』劫持");
    assert.equal(sh3?.data.cameraStyleId, "high_angle_dread", "SH03 高斜俯拍應命中 high_angle_dread");
    assert.deepEqual(sh1?.data.usedByShots, ["SH01 (0-4s)"], "自動生成的運鏡卡必帶 usedByShots");
    assert.equal(sh2?.data.appliedCameraStyleId, "static_locked_breathing");

    // 使用者於 SH02 切換為 orbit_180 並標注待改提示詞
    const flaggedSh2 = {
      ...sh2!,
      data: {
        ...sh2!.data,
        cameraStyleId: "orbit_180" as const,
        appliedCameraStyleId: "static_locked_breathing" as const,
        pendingPromptSync: true,
        changeRequest: {
          fromCameraStyleId: "static_locked_breathing" as const,
          toCameraStyleId: "orbit_180" as const,
          note: "改成半圓環繞更有壓迫感",
          requestedAt: new Date().toISOString(),
          requestedBy: "user",
        },
      },
    };
    const flagRes = (await fetch(
      `${address}/api/projects/${projectId}/canvas?episodeId=${encodeURIComponent(camEpId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: epAutoCam.revision,
          episodeId: camEpId,
          upsertNodes: [flaggedSh2],
        }),
      }
    ).then((r) => r.json())) as { canvas: { revision: number } };

    // MCP get_project_state 應跨集數偵測出這筆 pendingCameraChange
    const stateWithPending = await callMcpTool<{
      pendingCameraChangeCount: number;
      pendingCameraChanges: Array<{
        episodeId: string;
        cameraNodeId: string;
        fromCameraStyleId?: string;
        toCameraStyleId: string;
        note?: string;
      }>;
    }>("get_project_state", { projectId });
    assert.equal(stateWithPending.isError, false);
    assert.ok(stateWithPending.data.pendingCameraChangeCount >= 1);
    const hit = stateWithPending.data.pendingCameraChanges.find(
      (c) => c.episodeId === camEpId && c.cameraNodeId === sh2!.id
    );
    assert.ok(hit, "get_project_state 必須跨集數回報待改運鏡卡");
    assert.equal(hit?.fromCameraStyleId, "static_locked_breathing");
    assert.equal(hit?.toCameraStyleId, "orbit_180");
    assert.equal(hit?.note, "改成半圓環繞更有壓迫感");

    // MCP 依 episodeId 改寫提示詞並原子解除待改標注
    const updatedPromptText = multiFmtPrompt.replace(
      "固定机位抗压",
      "180度弧线环绕半圈停稳"
    );
    const syncMcpRes = await callMcpTool<{
      episodeId: string;
      revision: number;
      syncedCameraNodeIds?: string[];
    }>("upsert_nodes", {
      projectId,
      episodeId: camEpId,
      expectedRevision: flagRes.canvas.revision,
      changeReason: "依使用者標注：SH02 改為 180° 弧線環繞",
      markCameraChangeSyncedIds: [sh2!.id],
      nodes: [
        {
          id: "node_ep_cam_prm",
          type: "prompt",
          position: { x: 800, y: 200 },
          data: {
            label: "多格式分鏡測試",
            content: updatedPromptText,
            sourceTag: "AI 代理改寫",
            history: [],
          },
        },
      ],
    });
    assert.equal(syncMcpRes.isError, false);
    assert.equal(syncMcpRes.data.episodeId, camEpId);
    assert.deepEqual(syncMcpRes.data.syncedCameraNodeIds, [sh2!.id]);

    // 驗證歷史版本包含舊文與修改前基準運鏡快照（static_locked_breathing）
    const afterSyncCanvas = await callMcpTool<{
      revision: number;
      pendingCameraChangeCount: number;
      nodes: Array<{
        id: string;
        type: string;
        data: {
          content?: string;
          cameraStyleId?: string;
          appliedCameraStyleId?: string;
          pendingPromptSync?: boolean;
          history?: Array<{
            version: number;
            reason?: string;
            content: string;
            cameraSnapshot?: Array<{
              cameraNodeId: string;
              cameraStyleId: string;
              label?: string;
            }>;
          }>;
        };
      }>;
    }>("get_canvas", { projectId, episodeId: camEpId });
    assert.equal(afterSyncCanvas.data.pendingCameraChangeCount, 0);
    const syncedPrm = afterSyncCanvas.data.nodes.find((n) => n.id === "node_ep_cam_prm");
    assert.equal(syncedPrm?.data.history?.length, 1);
    assert.equal(syncedPrm?.data.history?.[0].reason, "依使用者標注：SH02 改為 180° 弧線環繞");
    const sh2Snap = syncedPrm?.data.history?.[0].cameraSnapshot?.find(
      (s) => s.cameraNodeId === sh2!.id
    );
    assert.equal(
      sh2Snap?.cameraStyleId,
      "static_locked_breathing",
      "歷史版本快照必須保存修改前的基準運鏡以便一鍵完整還原"
    );
    assert.equal(
      sh2Snap?.label,
      undefined,
      "pending 狀態切換後快照不應抄錄新運鏡 label，避免還原後 ID 與標題錯配"
    );

    // 還原至 v1：應自動備份當前版為 v2，並同步將提示詞與 SH02 運鏡卡還原至 static_locked_breathing
    const restoreRes = (await fetch(
      `${address}/api/projects/${projectId}/canvas/restore-prompt-version`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: afterSyncCanvas.data.revision,
          episodeId: camEpId,
          promptNodeId: "node_ep_cam_prm",
          targetVersion: 1,
          restoreCameraCards: true,
        }),
      }
    ).then((r) => r.json())) as {
      revision: number;
      restoredVersion: number;
      backupVersion: number;
      restoredCameraNodeIds: string[];
      canvas: {
        nodes: Array<{
          id: string;
          data: {
            content?: string;
            cameraStyleId?: string;
            appliedCameraStyleId?: string;
            pendingPromptSync?: boolean;
            history?: Array<{ version: number; reason?: string }>;
          };
        }>;
      };
    };
    assert.equal(restoreRes.restoredVersion, 1);
    assert.equal(restoreRes.backupVersion, 2);
    assert.ok(restoreRes.restoredCameraNodeIds.includes(sh2!.id));
    const restoredPrm = restoreRes.canvas.nodes.find((n) => n.id === "node_ep_cam_prm");
    const restoredSh2 = restoreRes.canvas.nodes.find((n) => n.id === sh2!.id);
    assert.equal(restoredPrm?.data.content, multiFmtPrompt, "提示詞應完整還原回 v1");
    assert.equal(restoredSh2?.data.cameraStyleId, "static_locked_breathing", "運鏡卡應同步還原回 v1 基準");
    assert.equal(restoredSh2?.data.appliedCameraStyleId, "static_locked_breathing");
    assert.equal(restoredSh2?.data.pendingPromptSync, false);
    assert.equal(restoredPrm?.data.history?.length, 2, "還原前必須自動備份目前版本");
    assert.ok(
      (restoredSh2 as { data: { label?: string } })?.data.label?.includes("固定"),
      "還原後 SH02 標題必須回到舊基準運鏡名稱而非殘留新名稱"
    );

    console.log(
      "[E2E] 21/21 全自動分鏡運鏡基準卡（多格式解析／防轉場劫持／分鏡歸屬／待改標注／MCP 跨集數同步／版本對比還原）通過"
    );

    console.log(
      "\n✅ 全部 21 項 Phase 1 + Phase 4A + Phase 4B + 電影風格與鏡頭庫 + Phase 5 進階製片三件套 ＋ 連戲預覽 ＋ 分鏡運鏡基準卡 端對端驗收測試通過！"
    );
  } finally {
    await app.close();
    await fs.rm(tmpData, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("❌ E2E 驗收失敗：", err);
  process.exit(1);
});
