import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  AgentEngineId,
  AgentRunRecord,
  AgentRunRecordSchema,
  AgentStatusInfo,
  CompiledClipPrompt,
  IDEA_STAGE_CHAR_LIMITS,
  IdeaDocumentMeta,
  IdeaPlatform,
  IdeaStage,
  IdeaStageParams,
  IdeaTextStagePayload,
  IdeaVideoEngine,
  LoadedSkillMeta,
  PromptPackPayload,
  PromptPackPayloadSchema,
  StoryboardPayload,
  StudioError,
} from "@studio/shared";
import type { StudioEventBus } from "./eventBus.js";
import type { ProjectStore } from "./store.js";
import type { IdeaStore } from "./ideaStore.js";
import type { IdeaContextCompiler } from "./ideaContextCompiler.js";
import { buildShotCameraBindingsFromShots } from "./cameraCardsHelper.js";
import {
  buildCompiledClipPrompt,
  buildSafeRevisionProposal,
  extractStructuredJson,
  hydrateStoryboardFromLlmRaw,
} from "./ideaValidator.js";
import { invokeOpenAiCompatibleLlm } from "../providers/openaiCompatibleAdapter.js";
import { invokeHermesCli } from "../providers/hermesCliAdapter.js";
import { invokeAgyCli } from "../providers/agyCliAdapter.js";
import type { AgentCliInvocationResult } from "../providers/agentCliTypes.js";

export interface SubmitIdeaRunInput {
  stage: IdeaStage;
  kind?: "generate" | "revise_storyboard" | "compile_prompts";
  engine: AgentEngineId;
  model?: string;
  profile?: string;
  // Stage 1-3 輸入控制
  inputSource?: "upstream" | "paste" | "file";
  inputFilePath?: string;
  inputText?: string;
  stageParams?: IdeaStageParams;
  // Stage 3 點評修訂參數
  globalComment?: string;
  shotComments?: Record<string, string>;
  allowAdjacent?: boolean;
  // Stage 4 編譯參數
  clipIds?: string[];
  targetPlatformOverride?: "auto" | IdeaPlatform;
}

const MAX_CONCURRENCY_PER_ENGINE = 2;

async function checkTcpOpen(host: string, port: number, timeoutMs = 300): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (ok: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.once("timeout", () => done(false));
  });
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * 雙引擎調度核心（Hermes + AGY Stateless Oneshot）
 * - Single-Flight 互斥鎖（409 RUN_IN_PROGRESS 附 activeRunId）
 * - 每引擎並發管控 + 5 分鐘失敗熔斷器
 * - 300ms 節流 SSE chunk + 5s 心跳 + Process Group 取消
 * - Stage 4 按 Clip 逐條獨立編譯（支援 clipIds 單段重試、保留已成功 Clip）
 */
export class AgentRunManager {
  private readonly singleFlight = new Map<string, string>(); // key -> runId
  private readonly abortControllers = new Map<string, AbortController>();
  private readonly activeByEngine: Record<AgentEngineId, number> = {
    openai_compatible: 0,
    hermes: 0,
    agy: 0,
  };
  private readonly queuedByEngine: Record<AgentEngineId, Array<() => void>> = {
    openai_compatible: [],
    hermes: [],
    agy: [],
  };
  private readonly failureHistory: Record<AgentEngineId, number[]> = {
    openai_compatible: [],
    hermes: [],
    agy: [],
  };
  private statusCache: { expiresAt: number; data: AgentStatusInfo[] } | null = null;

  constructor(
    private readonly projectStore: ProjectStore,
    private readonly ideaStore: IdeaStore,
    private readonly compiler: IdeaContextCompiler,
    private readonly eventBus: StudioEventBus
  ) {}

  private recordFailure(engine: AgentEngineId) {
    const now = Date.now();
    this.failureHistory[engine] = [
      ...this.failureHistory[engine].filter((ts) => now - ts < 5 * 60_000),
      now,
    ];
    this.statusCache = null;
  }

  private recordSuccess(engine: AgentEngineId) {
    this.failureHistory[engine] = [];
  }

  private isCircuitDegraded(engine: AgentEngineId): boolean {
    const now = Date.now();
    const recent = this.failureHistory[engine].filter((ts) => now - ts < 5 * 60_000);
    this.failureHistory[engine] = recent;
    return recent.length >= 2;
  }

  /**
   * 零 LLM 調用探測雙引擎健康狀態（快取 10s，絕不 spawn 真模型）
   */
  async getAgentsStatus(forceRefresh = false): Promise<AgentStatusInfo[]> {
    const now = Date.now();
    if (!forceRefresh && this.statusCache && this.statusCache.expiresAt > now) {
      return this.statusCache.data.map((item) => ({
        ...item,
        activeRunCount: this.activeByEngine[item.engineId],
        queuedCount: this.queuedByEngine[item.engineId].length,
      }));
    }

    const cfg = this.projectStore.config;
    const isMock = cfg.ideaAgentMode === "mock";
    const isLocalLlm =
      /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0|host\.docker\.internal)(:|\/|$)/i.test(
        cfg.llmBaseUrl
      );
    const llmConfigured = isMock || Boolean(cfg.llmApiKey) || isLocalLlm;

    const llmStatus: AgentStatusInfo["status"] = !llmConfigured
      ? "offline"
      : this.isCircuitDegraded("openai_compatible")
      ? "degraded"
      : this.activeByEngine.openai_compatible >= MAX_CONCURRENCY_PER_ENGINE
      ? "busy"
      : "online";

    const checkedAt = new Date().toISOString();
    const data: AgentStatusInfo[] = [
      {
        engineId: "openai_compatible",
        displayName: cfg.llmEngineLabel || "OpenAI-Compatible LLM",
        status: llmStatus,
        activeRunCount: this.activeByEngine.openai_compatible,
        maxConcurrency: MAX_CONCURRENCY_PER_ENGINE,
        queuedCount: this.queuedByEngine.openai_compatible.length,
        defaultModel: cfg.llmModel || "gpt-4o-mini",
        availableModels: Array.from(
          new Set(["default", cfg.llmModel || "gpt-4o-mini"])
        ),
        availableProfiles: ["default"],
        hint: isMock
          ? "MOCK 零費體驗模式就緒（無需 API Key 即可跑通四段編導與分鏡）"
          : !llmConfigured
          ? "請於 .env 設定 LLM_API_KEY（支援 OpenAI / OpenRouter / Gemini / DeepSeek / Ollama）"
          : llmStatus === "degraded"
          ? "近 5 分鐘連續失敗，請檢查 LLM_BASE_URL / LLM_API_KEY 或稍後重試"
          : `通用 OpenAI-Compatible 端點 (${cfg.llmBaseUrl}) · 模型 ${cfg.llmModel}`,
        lastCheckedAt: checkedAt,
      },
    ];

    // 僅當使用者於 .env 明確配置 HERMES_BIN 或 AGY_BIN 時，才額外掛載對應本機 CLI 引擎
    if (cfg.hermesBin) {
      const hermesBinOk = isMock ? true : await fileExists(cfg.hermesBin);
      const hermesStatus: AgentStatusInfo["status"] = !hermesBinOk
        ? "offline"
        : this.isCircuitDegraded("hermes")
        ? "degraded"
        : this.activeByEngine.hermes >= MAX_CONCURRENCY_PER_ENGINE
        ? "busy"
        : "online";
      data.push({
        engineId: "hermes",
        displayName: "Hermes CLI",
        status: hermesStatus,
        activeRunCount: this.activeByEngine.hermes,
        maxConcurrency: MAX_CONCURRENCY_PER_ENGINE,
        queuedCount: this.queuedByEngine.hermes.length,
        defaultModel: cfg.hermesDefaultModel || "default",
        availableModels: ["default"],
        availableProfiles: ["default", "writer", "reviewer"],
        hint: isMock
          ? "MOCK 測試模式就緒"
          : !hermesBinOk
          ? `找不到 Hermes CLI (${cfg.hermesBin})`
          : `本機 CLI 單輪隔離模式 · 預設 ${cfg.hermesDefaultModel}`,
        lastCheckedAt: checkedAt,
      });
    }

    if (cfg.agyBin) {
      const agyBinOk = isMock ? true : await fileExists(cfg.agyBin);
      let proxyOk = true;
      if (!isMock && cfg.cliHttpProxyUrl) {
        try {
          const u = new URL(cfg.cliHttpProxyUrl);
          const defaultPort = u.protocol === "https:" ? 443 : 80;
          proxyOk = await checkTcpOpen(u.hostname, Number(u.port) || defaultPort, 300);
        } catch {
          proxyOk = true;
        }
      }
      const agyStatus: AgentStatusInfo["status"] = !agyBinOk
        ? "offline"
        : !proxyOk || this.isCircuitDegraded("agy")
        ? "degraded"
        : this.activeByEngine.agy >= MAX_CONCURRENCY_PER_ENGINE
        ? "busy"
        : "online";
      data.push({
        engineId: "agy",
        displayName: "AGY CLI",
        status: agyStatus,
        activeRunCount: this.activeByEngine.agy,
        maxConcurrency: MAX_CONCURRENCY_PER_ENGINE,
        queuedCount: this.queuedByEngine.agy.length,
        defaultModel: cfg.agyDefaultModel || "default",
        availableModels: ["default"],
        availableProfiles: ["default"],
        hint: isMock
          ? "MOCK 測試模式就緒"
          : !agyBinOk
          ? `找不到 AGY CLI (${cfg.agyBin})`
          : !proxyOk
          ? `選配代理 (${cfg.cliHttpProxyUrl}) 未就緒`
          : `本機沙盒唯讀模式 · 預設 ${cfg.agyDefaultModel}`,
        lastCheckedAt: checkedAt,
      });
    }

    this.statusCache = { expiresAt: now + 10_000, data };
    return data;
  }

  private async acquireEngineSlot(
    engine: AgentEngineId,
    signal: AbortSignal
  ): Promise<void> {
    if (this.activeByEngine[engine] < MAX_CONCURRENCY_PER_ENGINE) {
      this.activeByEngine[engine]++;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const wake = () => {
        signal.removeEventListener("abort", onAbort);
        this.activeByEngine[engine]++;
        resolve();
      };
      const onAbort = () => {
        const idx = this.queuedByEngine[engine].indexOf(wake);
        if (idx >= 0) this.queuedByEngine[engine].splice(idx, 1);
        reject(new Error("CANCELLED: 排隊期間已取消"));
      };
      if (signal.aborted) {
        reject(new Error("CANCELLED: 已取消"));
        return;
      }
      signal.addEventListener("abort", onAbort);
      this.queuedByEngine[engine].push(wake);
    });
  }

  private releaseEngineSlot(engine: AgentEngineId) {
    this.activeByEngine[engine] = Math.max(0, this.activeByEngine[engine] - 1);
    const next = this.queuedByEngine[engine].shift();
    if (next) next();
  }

  private buildSingleFlightKey(
    projectId: string,
    ideaId: string,
    stage: IdeaStage,
    clipIds?: string[]
  ): string {
    if (stage === "prompts" && clipIds && clipIds.length === 1) {
      return `${projectId}:${ideaId}:prompts:${clipIds[0]}`;
    }
    return `${projectId}:${ideaId}:${stage}`;
  }

  async submitRun(
    projectId: string,
    ideaId: string,
    input: SubmitIdeaRunInput
  ): Promise<AgentRunRecord> {
    const ideaMeta = await this.ideaStore.getIdeaMeta(projectId, ideaId);
    const kind =
      input.kind ??
      (input.stage === "prompts"
        ? "compile_prompts"
        : input.stage === "storyboard" &&
          (input.globalComment?.trim() ||
            Object.values(input.shotComments ?? {}).some((v) => v.trim().length > 0))
        ? "revise_storyboard"
        : "generate");

    // 驗證輸入字數硬上限（僅針對 generate 階段 1-3）
    let resolvedInputText = input.inputText ?? "";
    let resolvedInputSource = input.inputSource ?? "paste";
    let derivedFromStageVersion: number | undefined;

    if (kind === "generate" && input.stage !== "prompts") {
      if (resolvedInputSource === "upstream") {
        if (input.stage === "script") {
          const prev = await this.ideaStore.getStageVersion<IdeaTextStagePayload>(
            projectId,
            ideaId,
            "prose"
          );
          if (!prev?.data.outputText.trim()) {
            throw new StudioError(
              "VALIDATION_ERROR",
              "尚未有正文可沿用；請先完成「草稿轉正文」，或改選「直接貼上／載入檔案」跳關使用。",
              400
            );
          }
          resolvedInputText = prev.data.outputText;
          derivedFromStageVersion = prev.version;
        } else if (input.stage === "storyboard") {
          const prev = await this.ideaStore.getStageVersion<IdeaTextStagePayload>(
            projectId,
            ideaId,
            "script"
          );
          if (!prev?.data.outputText.trim()) {
            throw new StudioError(
              "VALIDATION_ERROR",
              "尚未有劇本可沿用；請先完成「正文轉劇本」，或改選「直接貼上／載入檔案」跳關使用。",
              400
            );
          }
          resolvedInputText = prev.data.outputText;
          derivedFromStageVersion = prev.version;
        }
      } else if (resolvedInputSource === "file" && input.inputFilePath) {
        const fileRes = await this.ideaStore.readScriptFileContent(
          projectId,
          input.inputFilePath
        );
        resolvedInputText = fileRes.content;
      }

      const trimmedLen = resolvedInputText.trim().length;
      if (trimmedLen === 0) {
        throw new StudioError("VALIDATION_ERROR", "輸入內容不可為空", 400);
      }
      const limit = IDEA_STAGE_CHAR_LIMITS[input.stage];
      if (trimmedLen > limit.hard) {
        throw new StudioError(
          "VALIDATION_ERROR",
          `輸入字數（${trimmedLen} 字）超過本階段硬上限 ${limit.hard.toLocaleString()} 字，請先切分為單集段落再執行以防塞爆 Context。`,
          400,
          { charCount: trimmedLen, hardLimit: limit.hard }
        );
      }
    }

    // 確認 Stage 3 修訂與 Stage 4 編譯前已有分鏡
    let targetShotIds: string[] = [];
    if (kind === "revise_storyboard") {
      const sb = await this.ideaStore.getStageVersion<StoryboardPayload>(
        projectId,
        ideaId,
        "storyboard"
      );
      if (!sb || sb.data.shots.length === 0) {
        throw new StudioError("VALIDATION_ERROR", "尚未有分鏡表可供點評修訂", 400);
      }
      const lockedSet = new Set(
        sb.data.shots
          .filter((s) => s.approvalStatus === "approved_locked")
          .map((s) => s.shotId)
      );
      const explicit = Object.entries(input.shotComments ?? {})
        .filter(([, txt]) => txt.trim().length > 0)
        .map(([sid]) => sid)
        .filter((sid) => !lockedSet.has(sid));
      targetShotIds =
        explicit.length > 0
          ? explicit
          : sb.data.shots.filter((s) => !lockedSet.has(s.shotId)).map((s) => s.shotId);
      if (targetShotIds.length === 0) {
        throw new StudioError(
          "VALIDATION_ERROR",
          "所有分鏡目前皆已鎖定（🔒），請先解鎖欲修改的鏡次再送出點評。",
          400
        );
      }
    } else if (kind === "compile_prompts") {
      const sb = await this.ideaStore.getStageVersion<StoryboardPayload>(
        projectId,
        ideaId,
        "storyboard"
      );
      if (!sb || sb.data.clips.length === 0) {
        throw new StudioError("VALIDATION_ERROR", "請先完成分鏡表再生成完整提示詞", 400);
      }
    }

    // Single-Flight 互斥鎖防連點燒雙份
    const sfKey = this.buildSingleFlightKey(projectId, ideaId, input.stage, input.clipIds);
    const existingRunId = this.singleFlight.get(sfKey);
    if (existingRunId) {
      throw new StudioError(
        "RUN_IN_PROGRESS",
        `本階段目前已有進行中的執行任務 (${existingRunId})，已為您自動接管進度。`,
        409,
        { activeRunId: existingRunId }
      );
    }

    const runId = `run_${Date.now().toString(36)}_${randomUUID().slice(0, 5)}`;
    const now = new Date().toISOString();
    const runRecord = AgentRunRecordSchema.parse({
      runId,
      projectId,
      ideaId,
      stage: input.stage,
      kind,
      engine: input.engine,
      modelRequested: input.model,
      profileRequested: input.profile,
      status: "QUEUED",
      phase: "PREPARING_CONTEXT",
      phaseText: "已排隊，準備編譯上下文與權威規則...",
      progressPct: 5,
      targetShotIds,
      clipIds: input.clipIds,
      bytesReceived: 0,
      streamPreview: "",
      loadedSkills: [],
      contextWarnings: [],
      canRetryWithOtherEngine: true,
      createdAt: now,
      updatedAt: now,
      requestSnapshot: {
        ...input,
        inputSource: resolvedInputSource,
        inputText: resolvedInputText,
        derivedFromStageVersion,
      },
    });

    await this.ideaStore.saveRun(runRecord);
    const ac = new AbortController();
    this.singleFlight.set(sfKey, runId);
    this.abortControllers.set(runId, ac);

    // 同步記錄 activeRunIds 到 meta（不跳 revision 免干擾使用者編輯樂觀鎖，直接事件推播）
    this.eventBus.publish(projectId, "idea.run.started", {
      runId,
      ideaId,
      stage: input.stage,
      kind,
      engine: input.engine,
      targetShotIds,
      clipIds: input.clipIds,
    });

    // 非同步背景執行
    void this.executeRun(
      runRecord,
      ideaMeta,
      {
        ...input,
        inputSource: resolvedInputSource,
        inputText: resolvedInputText,
        derivedFromStageVersion,
      },
      sfKey,
      ac.signal
    );

    return runRecord;
  }

  async cancelRun(projectId: string, ideaId: string, runId: string): Promise<AgentRunRecord> {
    const run = await this.ideaStore.getRun(projectId, ideaId, runId);
    const ac = this.abortControllers.get(runId);
    if (ac) {
      ac.abort();
      return {
        ...run,
        status: "CANCELLED",
        phase: "DONE",
        phaseText: "正在終止子行程群組...",
        updatedAt: new Date().toISOString(),
      };
    }
    return run;
  }

  async retryRun(
    projectId: string,
    ideaId: string,
    runId: string,
    overrides: {
      overrideEngine?: AgentEngineId;
      overrideModel?: string;
      overrideProfile?: string;
      clipIds?: string[];
    } = {}
  ): Promise<AgentRunRecord> {
    const prev = await this.ideaStore.getRun(projectId, ideaId, runId);
    const snap = (prev.requestSnapshot ?? {}) as Partial<SubmitIdeaRunInput>;
    return this.submitRun(projectId, ideaId, {
      stage: prev.stage,
      kind: prev.kind,
      engine: overrides.overrideEngine ?? prev.engine,
      model: overrides.overrideModel ?? prev.modelRequested,
      profile: overrides.overrideProfile ?? prev.profileRequested,
      inputSource: snap.inputSource,
      inputFilePath: snap.inputFilePath,
      inputText: snap.inputText,
      stageParams: snap.stageParams,
      globalComment: snap.globalComment,
      shotComments: snap.shotComments,
      allowAdjacent: snap.allowAdjacent,
      clipIds: overrides.clipIds ?? prev.clipIds,
      targetPlatformOverride: snap.targetPlatformOverride,
    });
  }

  private async invokeEngineRaw(
    run: AgentRunRecord,
    promptText: string,
    workDir: string,
    signal: AbortSignal,
    onChunk: (delta: string) => void,
    onBytes: (b: number) => void,
    mockContext: {
      stage: IdeaStage;
      kind: AgentRunRecord["kind"];
      clipId?: string;
      targetShotIds?: string[];
      storyboard?: StoryboardPayload;
    }
  ): Promise<AgentCliInvocationResult> {
    const cfg = this.projectStore.config;
    if (cfg.ideaAgentMode === "mock") {
      return this.invokeMockEngine(run, mockContext, onChunk, onBytes, signal);
    }
    const common = {
      runId: run.runId,
      workDir,
      promptText,
      model: run.modelRequested,
      profile: run.profileRequested,
      timeoutMs: 300_000,
      silentWatchdogMs: 90_000,
      signal,
      onTextChunk: onChunk,
      onBytes,
      onModelDetected: (m: string) => {
        run.modelUsed = m;
      },
    };
    if (run.engine === "openai_compatible") {
      return invokeOpenAiCompatibleLlm(cfg, common);
    }
    return run.engine === "hermes"
      ? invokeHermesCli(cfg, common)
      : invokeAgyCli(cfg, common);
  }

  private async invokeMockEngine(
    run: AgentRunRecord,
    ctx: {
      stage: IdeaStage;
      kind: AgentRunRecord["kind"];
      clipId?: string;
      targetShotIds?: string[];
      storyboard?: StoryboardPayload;
    },
    onChunk: (delta: string) => void,
    onBytes: (b: number) => void,
    signal: AbortSignal
  ): Promise<AgentCliInvocationResult> {
    const started = Date.now();
    await new Promise((r) => setTimeout(r, 80));
    if (signal.aborted) throw new Error("CANCELLED: 已取消");

    let text = "";
    if (ctx.kind === "generate" && ctx.stage === "prose") {
      text = [
        "雨夜的老街深巷裡，一盞復古暖黃油燈在木廊下微弱搖晃。C01 站在濡濕的青石階前，沒有立刻推門，只用指節緩慢按住銅提把，彷彿在確認門後那道幾乎聽不見的呼吸。",
        "",
        "晚風沿著牆角細縫輕輕擦過，發出細碎沙沙聲。門板突然從內側鬆開半寸，一張摺疊的牛皮紙條滑落在地，邊緣沾著尚未乾透的雨水。",
      ].join("\n");
    } else if (ctx.kind === "generate" && ctx.stage === "script") {
      text = [
        "### 場次 01｜S01 雨夜老巷木門廊｜夜｜外",
        "**[建議分段 CL01 · 12s · HappyWan R2V]**",
        "- **動作**：C01 提著復古油燈（P01）停在門階外，指節收緊一秒，下頷肌微繃，目光盯著門縫。",
        "- **聲景**：平緩晚風輕拂巷口細碎沙沙聲；木門軸極輕一聲吱呀。",
        "- **C01**（壓低冷靜、語速緩慢）：「門開了，人卻不在裡面。」",
        "",
        "### 場次 02｜S01 門縫微表情特寫｜夜｜內外門檻",
        "**[建議分段 CL02 · 8s · Seedance 2.5 Flash R2V]**",
        "- **動作**：C02 躲在門後陰影中，眼尾微顫卻強裝鎮定，喉結輕滾。",
        "- **C02**（停頓半拍、壓低聲線）：「別進來。」",
      ].join("\n");
    } else if (ctx.kind === "generate" && ctx.stage === "storyboard") {
      const mockObj = {
        styleBible: {
          aspectRatio: "21:9",
          filmStock: "Kodak Vision3 500T",
          lightingDirection: "左後方暖黃油燈主光，右側冷月微弱輪廓光",
          colorPalette: {
            primary65: "深炭青夜色",
            secondary25: "濕冷石階灰褐",
            baseAccent10: "門廊微弱暖金燈光",
            burstAccents: [{ shotId: "SH03", colorDesc: "門縫瞬間蒼白冷閃" }],
          },
          spatialAnchors: {
            left: "斑駁木燈柱",
            center: "半開木門",
            right: "濕滑石磚巷牆",
            axisRule: "C01 居畫面左側面向右方門洞",
          },
          stateMonotonicAxis: "乾衣微潮 → 褲腳濺水 → 紙條沾濕",
          audioBaseline: "無配樂；暗夜尾鏡守平緩晚風輕拂巷口細碎沙沙聲",
        },
        clips: [
          {
            clipId: "CL01",
            title: "門廊試探與開縫",
            recommendedEngine: "happywan",
            recommendedPlatform: "renoise",
            generationMode: "R2V",
            routeRationale: "暗場多鏡硬切由 HappyWan 主力負責",
            cutStyle: "硬切",
            genrePacing: "雨夜懸疑電影實拍，前穩後緊",
            crossClipCut: "動作匹配硬切進門縫微表情",
            audioBridge: "環境冷風沙沙聲延續過渡",
          },
          {
            clipId: "CL02",
            title: "門後微表情特寫",
            recommendedEngine: "seedance_2_5_flash",
            recommendedPlatform: "renoise",
            generationMode: "R2V",
            routeRationale: "細膩眼尾微顫與壓抑對白專線",
            cutStyle: "硬切",
            genrePacing: "壓抑緊繃特寫",
          },
        ],
        shots: [
          {
            shotId: "sh_m1",
            clipId: "CL01",
            durationSec: 5,
            shotSize: "中全景",
            cameraStyleId: "low_angle_tilt_up",
            cameraMoveSummary: "低角緩推向門階",
            openingFrame: "左側暖黃油燈光灑落青石階，C01 持 P01 立於門前三步",
            mainAction: "C01 指節輕扣燈柄，右腳試探踏上半級石階隨即停住",
            endState: "C01 身體微傾停於門檻外，目光鎖定門縫",
            assetCodes: ["C01", "P01", "S01"],
            soundHint: "鞋底壓過濕磚一聲輕響，平緩晚風輕拂巷口細碎沙沙聲",
            dialogue: [],
            controlTags: ["[有動機運鏡]"],
            transitionNote: "硬切",
          },
          {
            shotId: "sh_m2",
            clipId: "CL01",
            durationSec: 5,
            shotSize: "中近景",
            cameraStyleId: "reveal_pan_horizontal",
            cameraMoveSummary: "固定微搖跟門縫",
            openingFrame: "老舊木門微開半寸，摺疊牛皮紙條自門縫滑落",
            mainAction: "C01 低眼看著紙條，下頷微收，壓低聲音開口",
            endState: "C01 保持側身停在門外未越界",
            assetCodes: ["C01", "S01", "A01"],
            soundHint: "木門軸極輕吱呀聲，晚風細碎沙沙聲",
            dialogue: [
              {
                speakerCode: "C01",
                voiceAssetCode: "A01",
                delivery: "低沉冷靜",
                line: "門開了，人卻不在裡面。",
                mouthSync: "口型同步",
              },
            ],
            controlTags: ["[避正臉特寫]"],
            transitionNote: "硬切",
          },
          {
            shotId: "sh_m3",
            clipId: "CL02",
            durationSec: 6,
            shotSize: "60度側臉近景",
            cameraStyleId: "slow_dolly_in",
            cameraMoveSummary: "極慢推近側臉",
            openingFrame: "門後陰影內僅露 C02 半邊側臉與緊扣門框的手指",
            mainAction: "C02 喉結輕滾、眼尾微顫卻強壓呼吸，開口警告",
            endState: "C02 手指緊摳門框木紋，目光未偏移",
            assetCodes: ["C02", "S01", "A02"],
            soundHint: "極輕吸氣聲，平緩晚風輕拂巷口細碎沙沙聲",
            dialogue: [
              {
                speakerCode: "C02",
                voiceAssetCode: "A02",
                delivery: "冰冷壓抑",
                line: "別進來。",
                mouthSync: "口型同步",
              },
            ],
            controlTags: ["[保護層微表情]"],
            transitionNote: "硬切",
          },
        ],
      };
      text = `<<<STUDIO_JSON_START>>>\n${JSON.stringify(mockObj, null, 2)}\n<<<STUDIO_JSON_END>>>`;
    } else if (ctx.kind === "revise_storyboard") {
      const firstTarget = ctx.targetShotIds?.[0] || ctx.storyboard?.shots[0]?.shotId || "sh_m1";
      const lockedShot = ctx.storyboard?.shots.find(
        (s) => s.approvalStatus === "approved_locked"
      );
      const mockPatch = {
        revisionAudit3Lines: [
          `改動鏡次：更新目標鏡 ${firstTarget}`,
          "刪除/替換詞：強化物理微動作並守暗夜晚風細碎沙沙聲",
          "聚焦變量：依導演點評微調節奏與壓抑層次",
        ],
        targetPatches: [
          {
            op: "update",
            shotId: firstTarget,
            patch: {
              mainAction: "（依點評修訂）角色指節緩慢扣緊燈柄半秒後停頓，側身壓低重心觀察門縫",
              soundHint: "平緩晚風輕拂巷口細碎沙沙聲，靴底極輕擦石聲",
            },
            reason: "回應導演點評強化壓抑節奏",
          },
          ...(lockedShot
            ? [
                {
                  op: "delete",
                  shotId: lockedShot.shotId,
                  reason: "測試後端硬攔截已鎖定鏡刪除企圖",
                },
              ]
            : []),
        ],
        proposedAdjacentPatches: [],
        continuityConflictAlerts: [],
      };
      text = `<<<STUDIO_JSON_START>>>\n${JSON.stringify(mockPatch, null, 2)}\n<<<STUDIO_JSON_END>>>`;
    } else {
      const cid = ctx.clipId || "CL01";
      const clipObj = ctx.storyboard?.clips.find((c) => c.clipId === cid);
      const shots = ctx.storyboard?.shots.filter((s) => s.clipId === cid) ?? [];
      const codes = Array.from(new Set(shots.flatMap((s) => s.assetCodes)));
      const codeLock = codes.map((c) => `{{ASSET:${c}}}`).join("、");
      const totalSec = clipObj?.targetDurationSec || 10;
      const lines = [
        `${totalSec}秒${Math.max(1, shots.length)}镜硬切，暗夜民俗悬疑实拍，前稳后紧。`,
        `全局基准：胶片质感暗场控制，第0秒素材锁定${codeLock || "{{ASSET:C01}}"}。`,
        ...shots.map(
          (s) =>
            `${s.startSec}-${s.endSec}秒（${s.shotSize}，${s.cameraMoveSummary}）：${s.openingFrame}。${s.mainAction}。终态：${s.endState}。声景：${s.soundHint}。`
        ),
      ];
      const mockCompiled = {
        templatePrompt: lines.join("\n"),
        agentSelfCheckSummary: "物理幾何連貫、切點預留 -0.45s、無反向召喚否定詞（MOCK）。",
      };
      text = `<<<STUDIO_JSON_START>>>\n${JSON.stringify(mockCompiled, null, 2)}\n<<<STUDIO_JSON_END>>>`;
    }

    onBytes(Buffer.byteLength(text, "utf8"));
    onChunk(text);
    return {
      text,
      modelUsed: `${run.engine}-mock-v1`,
      tokens: { input: 320, output: Math.round(text.length / 2) },
      elapsedMs: Date.now() - started,
    };
  }

  private async executeRun(
    run: AgentRunRecord,
    ideaMeta: IdeaDocumentMeta,
    input: SubmitIdeaRunInput & { derivedFromStageVersion?: number },
    sfKey: string,
    signal: AbortSignal
  ): Promise<void> {
    const baseWorkRoot = path.join(
      this.projectStore.getProjectPaths(run.projectId).cacheDir,
      "agent-workspaces",
      run.engine,
      run.runId
    );

    // 300ms 節流 SSE chunk 推播緩衝 + 5s 心跳
    let chunkBuf = "";
    let chunkTimer: ReturnType<typeof setTimeout> | null = null;
    const flushChunk = () => {
      if (!chunkBuf) return;
      const delta = chunkBuf;
      chunkBuf = "";
      run.streamPreview = (run.streamPreview + delta).slice(-6000);
      this.eventBus.publish(run.projectId, "idea.run.chunk", {
        runId: run.runId,
        ideaId: run.ideaId,
        stage: run.stage,
        delta,
        bytesReceived: run.bytesReceived,
      });
    };
    const pushChunk = (delta: string) => {
      chunkBuf += delta;
      if (!chunkTimer) {
        chunkTimer = setTimeout(() => {
          chunkTimer = null;
          flushChunk();
        }, 300);
      }
    };

    const runStartedAt = Date.now();
    const heartbeatTimer = setInterval(() => {
      this.eventBus.publish(run.projectId, "idea.run.heartbeat", {
        runId: run.runId,
        ideaId: run.ideaId,
        stage: run.stage,
        elapsedSec: Math.round((Date.now() - runStartedAt) / 1000),
        bytesReceived: run.bytesReceived,
      });
    }, 5000);

    const setPhase = async (
      phase: AgentRunRecord["phase"],
      phaseText: string,
      progressPct: number,
      extra?: Partial<AgentRunRecord>
    ) => {
      run.phase = phase;
      run.phaseText = phaseText;
      run.progressPct = progressPct;
      run.updatedAt = new Date().toISOString();
      if (extra) Object.assign(run, extra);
      await this.ideaStore.saveRun(run);
      this.eventBus.publish(run.projectId, "idea.run.progress", {
        runId: run.runId,
        ideaId: run.ideaId,
        stage: run.stage,
        phase: run.phase,
        phaseText: run.phaseText,
        progressPct: run.progressPct,
        clipProgress: run.clipProgress,
        loadedSkills: run.loadedSkills,
      });
    };

    let slotAcquired = false;
    try {
      await this.acquireEngineSlot(run.engine, signal);
      slotAcquired = true;

      run.status = "RUNNING";
      await setPhase("PREPARING_CONTEXT", "正在載入單一權威導演 Skills 與專案上下文...", 12);

      const mergedParams: IdeaStageParams = {
        ...ideaMeta.stageParams,
        ...(input.stageParams ?? {}),
      };

      if (run.kind === "generate" && run.stage !== "prompts") {
        const pack = await this.compiler.compileStagePrompt(
          run.projectId,
          ideaMeta,
          run.stage,
          input.inputText || "",
          mergedParams
        );
        run.loadedSkills = pack.loadedSkills;
        run.contextWarnings = pack.contextWarnings;

        await setPhase(
          "SPAWNING",
          `正在啟動 ${run.engine.toUpperCase()}（Stateless 隔離執行）...`,
          25
        );

        const rawRes = await this.invokeEngineRaw(
          run,
          pack.promptText,
          baseWorkRoot,
          signal,
          (delta) => {
            if (run.phase !== "STREAMING") {
              run.phase = "STREAMING";
              run.phaseText = `${run.engine.toUpperCase()} 正在撰寫內容...`;
              run.progressPct = 55;
            }
            pushChunk(delta);
          },
          (b) => {
            run.bytesReceived += b;
          },
          { stage: run.stage, kind: run.kind }
        );
        flushChunk();
        run.modelUsed = rawRes.modelUsed;
        run.tokens = rawRes.tokens;

        if (run.stage === "prose" || run.stage === "script") {
          await setPhase("VALIDATING", "正在原子存檔並同步 Markdown 交接單...", 90);
          const cleanOut = rawRes.text.trim();
          const payload: IdeaTextStagePayload = {
            inputSource: input.inputSource ?? "paste",
            inputFilePath: input.inputFilePath,
            inputDraftText: input.inputText || "",
            outputText: cleanOut,
            wordCount: cleanOut.replace(/\s+/g, "").length,
          };
          const saved = await this.ideaStore.saveNewStageVersion(run.projectId, run.ideaId, {
            stage: run.stage,
            data: payload,
            author: run.engine,
            engine: run.engine,
            modelUsed: rawRes.modelUsed,
            derivedFromStageVersion: input.derivedFromStageVersion,
            loadedSkills: pack.loadedSkills,
            contextWarnings: pack.contextWarnings,
            tokens: rawRes.tokens,
            elapsedMs: rawRes.elapsedMs,
            summary: `${run.engine.toUpperCase()} 生成 ${payload.wordCount} 字`,
            stageParamsPatch: mergedParams,
          });
          run.resultVersion = saved.version.version;
        } else {
          // Stage 3: Storyboard JSON 解析 ＋ 1x 自動格式修復 ＋ 確定性水合
          await setPhase("VALIDATING", "正在抽取結構化分鏡 JSON 並確定性匹配 @material...", 82);
          let parsedJson: unknown;
          try {
            parsedJson = extractStructuredJson(rawRes.text);
          } catch (parseErr) {
            await setPhase(
              "AUTO_REPAIRING",
              "偵測到 JSON 格式輕微偏移，正在執行單次純格式自動修復...",
              86
            );
            const repairPrompt = `你前一次輸出的 JSON 格式解析失敗（錯誤：${(parseErr as Error).message}）。請僅將以下原始分鏡內容修復為完全合法的 JSON，保留所有鏡頭內容，嚴格包裹於 <<<STUDIO_JSON_START>>> 與 <<<STUDIO_JSON_END>>> 之間，不要輸出任何解說文字：\n\n${rawRes.text.slice(0, 14000)}`;
            const repaired = await this.invokeEngineRaw(
              run,
              repairPrompt,
              path.join(baseWorkRoot, "repair"),
              signal,
              () => {},
              (b) => {
                run.bytesReceived += b;
              },
              { stage: "storyboard", kind: "generate" }
            );
            parsedJson = extractStructuredJson(repaired.text);
          }

          const manifest = await this.projectStore.getManifest(run.projectId);
          const defaultEngine: IdeaVideoEngine =
            mergedParams.defaultEngine === "seedance_2_5_flash"
              ? "seedance_2_5_flash"
              : mergedParams.defaultEngine === "wan_3_0"
              ? "wan_3_0"
              : "happywan";
          const hydrated = hydrateStoryboardFromLlmRaw(
            parsedJson,
            {
              inputSource: input.inputSource ?? "upstream",
              inputFilePath: input.inputFilePath,
              inputScriptText: input.inputText || "",
              defaultPlatform: mergedParams.defaultPlatform ?? "renoise",
              defaultEngine,
              aspectRatio: mergedParams.aspectRatio ?? "21:9",
              filmStock: mergedParams.filmStock ?? "Kodak Vision3 500T",
            },
            manifest
          );

          const saved = await this.ideaStore.saveNewStageVersion(run.projectId, run.ideaId, {
            stage: "storyboard",
            data: hydrated,
            author: run.engine,
            engine: run.engine,
            modelUsed: rawRes.modelUsed,
            derivedFromStageVersion: input.derivedFromStageVersion,
            loadedSkills: pack.loadedSkills,
            contextWarnings: pack.contextWarnings,
            tokens: rawRes.tokens,
            elapsedMs: rawRes.elapsedMs,
            summary: `${run.engine.toUpperCase()} 生成 ${hydrated.clips.length} 段 / ${hydrated.shots.length} 鏡`,
            stageParamsPatch: mergedParams,
          });
          run.resultVersion = saved.version.version;
        }
      } else if (run.kind === "revise_storyboard") {
        const sbVer = await this.ideaStore.getStageVersion<StoryboardPayload>(
          run.projectId,
          run.ideaId,
          "storyboard"
        );
        if (!sbVer) throw new Error("找不到現行分鏡版本");

        const { pack, targetShotIds } = await this.compiler.compileRevisionPrompt(
          run.projectId,
          ideaMeta,
          sbVer.data,
          {
            globalComment: input.globalComment,
            shotComments: input.shotComments ?? {},
            allowAdjacent: input.allowAdjacent ?? true,
          }
        );
        run.loadedSkills = pack.loadedSkills;
        run.contextWarnings = pack.contextWarnings;
        run.targetShotIds = targetShotIds;

        await setPhase(
          "SPAWNING",
          `正在派給 ${run.engine.toUpperCase()} 依據點評進行精準修訂...`,
          28
        );

        const rawRes = await this.invokeEngineRaw(
          run,
          pack.promptText,
          baseWorkRoot,
          signal,
          (delta) => {
            if (run.phase !== "STREAMING") {
              run.phase = "STREAMING";
              run.phaseText = `${run.engine.toUpperCase()} 正在擬定修訂提案...`;
              run.progressPct = 58;
            }
            pushChunk(delta);
          },
          (b) => {
            run.bytesReceived += b;
          },
          {
            stage: "storyboard",
            kind: "revise_storyboard",
            targetShotIds,
            storyboard: sbVer.data,
          }
        );
        flushChunk();
        run.modelUsed = rawRes.modelUsed;
        run.tokens = rawRes.tokens;

        await setPhase("VALIDATING", "正在驗證修訂提案與鎖定鏡硬保護...", 85);
        let parsedJson: unknown;
        try {
          parsedJson = extractStructuredJson(rawRes.text);
        } catch (parseErr) {
          await setPhase("AUTO_REPAIRING", "正在執行修訂提案 JSON 純格式自動修復...", 88);
          const repaired = await this.invokeEngineRaw(
            run,
            `前一次修訂 JSON 解析失敗（${(parseErr as Error).message}），請修正為合法 JSON 並以 <<<STUDIO_JSON_START>>> ... <<<STUDIO_JSON_END>>> 包裹：\n\n${rawRes.text.slice(0, 12000)}`,
            path.join(baseWorkRoot, "repair"),
            signal,
            () => {},
            (b) => {
              run.bytesReceived += b;
            },
            {
              stage: "storyboard",
              kind: "revise_storyboard",
              targetShotIds,
              storyboard: sbVer.data,
            }
          );
          parsedJson = extractStructuredJson(repaired.text);
        }

        const proposal = buildSafeRevisionProposal(parsedJson, {
          ideaId: run.ideaId,
          runId: run.runId,
          engine: run.engine,
          modelUsed: rawRes.modelUsed,
          baseVersion: sbVer.version,
          storyboard: sbVer.data,
          globalComment: input.globalComment,
          shotComments: input.shotComments ?? {},
          targetShotIds,
          allowAdjacent: input.allowAdjacent ?? true,
          loadedSkills: pack.loadedSkills,
          contextWarnings: pack.contextWarnings,
        });

        await this.ideaStore.saveProposal(run.projectId, run.ideaId, proposal);
        await this.ideaStore.updateIdeaMeta(run.projectId, run.ideaId, (cur) => ({
          ...cur,
          pendingProposalId: proposal.proposalId,
        }));
        run.resultProposalId = proposal.proposalId;
      } else {
        // Stage 4: 按 Clip 逐條 Stateless Oneshot 編譯（物理零雙重載入 + 支援 clipIds 單段重試）
        const sbVer = await this.ideaStore.getStageVersion<StoryboardPayload>(
          run.projectId,
          run.ideaId,
          "storyboard"
        );
        if (!sbVer) throw new Error("找不到現行分鏡版本");
        const manifest = await this.projectStore.getManifest(run.projectId);
        const styleLib = await this.projectStore.loadStyleLibrary().catch(() => null);
        const prevPromptsVer = await this.ideaStore.getStageVersion<PromptPackPayload>(
          run.projectId,
          run.ideaId,
          "prompts"
        );
        const prevClipMap = new Map<string, CompiledClipPrompt>(
          (prevPromptsVer?.data.clips ?? []).map((c) => [c.clipId, c])
        );

        const requestedClipSet =
          input.clipIds && input.clipIds.length > 0 ? new Set(input.clipIds) : null;
        const targetClips = requestedClipSet
          ? sbVer.data.clips.filter((c) => requestedClipSet.has(c.clipId))
          : sbVer.data.clips;

        if (targetClips.length === 0) {
          throw new Error("找不到指定要編譯的 Clip");
        }

        const platformOverride = input.targetPlatformOverride ?? "auto";
        const allCompiledByClipId = new Map<string, CompiledClipPrompt>(prevClipMap);
        const aggregatedSkills = new Map<string, LoadedSkillMeta>();
        const aggregatedWarnings: string[] = [];
        let totalInTokens = 0;
        let totalOutTokens = 0;
        let successCount = 0;

        for (let idx = 0; idx < targetClips.length; idx++) {
          if (signal.aborted) throw new Error("CANCELLED: 使用者已取消");
          const clip = targetClips[idx];
          const clipShots = sbVer.data.shots.filter((s) => s.clipId === clip.clipId);
          const targetPlatform: IdeaPlatform =
            platformOverride === "auto" ? clip.recommendedPlatform : platformOverride;

          // 5 行唯讀跨段連續性交接摘要（從前一個 Clip 取得）
          const globalClipIdx = sbVer.data.clips.findIndex((c) => c.clipId === clip.clipId);
          let prevHandoff: string | null = null;
          if (globalClipIdx > 0) {
            const prevClip = sbVer.data.clips[globalClipIdx - 1];
            const prevShots = sbVer.data.shots.filter((s) => s.clipId === prevClip.clipId);
            const lastShot = prevShots[prevShots.length - 1];
            if (lastShot) {
              prevHandoff = [
                `- 上一段編號：${prevClip.clipId}（${prevClip.title}）`,
                `- 上段末鏡 ${lastShot.shotNumber} 終態：${lastShot.endState}`,
                `- 跨段切鏡策略：${prevClip.crossClipCut || lastShot.transitionNote || "硬切"}`,
                `- 音軌銜接：${prevClip.audioBridge || lastShot.soundHint || "環境音自然延續"}`,
              ].join("\n");
            }
          }

          const pack = await this.compiler.compileClipPromptContext(
            run.projectId,
            ideaMeta,
            sbVer.data,
            clip,
            clipShots,
            prevHandoff,
            targetPlatform
          );
          for (const sk of pack.loadedSkills) aggregatedSkills.set(sk.id, sk);
          aggregatedWarnings.push(...pack.contextWarnings);

          const pct = Math.round(15 + (idx / targetClips.length) * 75);
          await setPhase(
            "STREAMING",
            `正在獨立編譯 ${clip.clipId}（${idx + 1}/${targetClips.length} · ${clip.recommendedEngine}）...`,
            pct,
            {
              clipProgress: {
                current: idx + 1,
                total: targetClips.length,
                clipId: clip.clipId,
                engineLabel: clip.recommendedEngine,
              },
              loadedSkills: Array.from(aggregatedSkills.values()),
            }
          );

          try {
            const clipWorkDir = path.join(baseWorkRoot, clip.clipId);
            const rawRes = await this.invokeEngineRaw(
              run,
              pack.promptText,
              clipWorkDir,
              signal,
              pushChunk,
              (b) => {
                run.bytesReceived += b;
              },
              {
                stage: "prompts",
                kind: "compile_prompts",
                clipId: clip.clipId,
                storyboard: sbVer.data,
              }
            );
            flushChunk();
            run.modelUsed = rawRes.modelUsed;
            totalInTokens += rawRes.tokens?.input ?? 0;
            totalOutTokens += rawRes.tokens?.output ?? 0;

            let parsedObj: Record<string, unknown>;
            try {
              const rawParsed = extractStructuredJson(rawRes.text);
              parsedObj =
                rawParsed && typeof rawParsed === "object"
                  ? (rawParsed as Record<string, unknown>)
                  : { templatePrompt: rawRes.text.trim() };
            } catch {
              // 若模型直接吐出乾淨純提示詞而非 JSON 殼，安全包覆而不浪費重跑
              parsedObj = {
                templatePrompt: rawRes.text
                  .replace(/<<<STUDIO_JSON_START>>>|<<<STUDIO_JSON_END>>>/g, "")
                  .trim(),
                agentSelfCheckSummary: "已直接提取原味提示詞並通過靜態預檢。",
              };
            }

            const templatePrompt =
              typeof parsedObj.templatePrompt === "string" &&
              parsedObj.templatePrompt.trim()
                ? parsedObj.templatePrompt.trim()
                : rawRes.text.trim();

            const compiledClip = buildCompiledClipPrompt({
              clip,
              clipShots,
              targetPlatform,
              templatePrompt,
              agentSelfCheckSummary:
                typeof parsedObj.agentSelfCheckSummary === "string"
                  ? parsedObj.agentSelfCheckSummary
                  : undefined,
              loadedSkills: pack.loadedSkills,
              contextWarnings: pack.contextWarnings,
              compiledByEngine: run.engine,
              compiledByModel: rawRes.modelUsed,
              aspectRatio: sbVer.data.styleBible.aspectRatio,
              burstAccents: sbVer.data.styleBible.colorPalette.burstAccents,
              manifest,
              shotCameraBindings: buildShotCameraBindingsFromShots(clipShots, styleLib),
            });
            allCompiledByClipId.set(clip.clipId, compiledClip);
            successCount++;
          } catch (clipErr) {
            if (signal.aborted) throw clipErr;
            // 單段失敗保留該段錯誤資訊，讓其他已成功段不作廢，可單段重試！
            const errMsg =
              clipErr instanceof Error ? clipErr.message : String(clipErr);
            const fallbackClip = buildCompiledClipPrompt({
              clip,
              clipShots,
              targetPlatform,
              templatePrompt: `（本段編譯失敗：${errMsg}，請點擊本段「單段重試」）`,
              loadedSkills: pack.loadedSkills,
              contextWarnings: pack.contextWarnings,
              compiledByEngine: run.engine,
              compiledByModel: run.modelUsed || "",
              aspectRatio: sbVer.data.styleBible.aspectRatio,
              manifest,
              shotCameraBindings: buildShotCameraBindingsFromShots(clipShots, styleLib),
            });
            fallbackClip.compileError = errMsg;
            fallbackClip.hardBlockers.unshift({
              code: "CLIP_COMPILE_FAILED",
              severity: "hard",
              message: `本段編譯失敗：${errMsg}`,
              suggestedFix: "請點擊本段「單段重試」或改派另一引擎重編本段。",
            });
            allCompiledByClipId.set(clip.clipId, fallbackClip);
          }
        }

        if (successCount === 0) {
          throw new Error("所有指定 Clip 均編譯失敗，請檢查引擎狀態或切換另一引擎重試。");
        }

        // 依現行分鏡 Clip 順序重排並儲存新版 PromptPack
        const orderedClips = sbVer.data.clips
          .map((c) => allCompiledByClipId.get(c.clipId))
          .filter((c): c is CompiledClipPrompt => Boolean(c));

        const packPayload: PromptPackPayload = PromptPackPayloadSchema.parse({
          sourceStoryboardVersion: sbVer.version,
          clips: orderedClips,
        });

        run.loadedSkills = Array.from(aggregatedSkills.values());
        run.contextWarnings = Array.from(new Set(aggregatedWarnings));
        run.tokens = { input: totalInTokens, output: totalOutTokens };

        const saved = await this.ideaStore.saveNewStageVersion(run.projectId, run.ideaId, {
          stage: "prompts",
          data: packPayload,
          author: run.engine,
          engine: run.engine,
          modelUsed: run.modelUsed,
          derivedFromStageVersion: sbVer.version,
          loadedSkills: run.loadedSkills,
          contextWarnings: run.contextWarnings,
          tokens: run.tokens,
          elapsedMs: Date.now() - runStartedAt,
          summary: `${run.engine.toUpperCase()} 編譯 ${successCount}/${targetClips.length} 段完整提示詞`,
        });
        run.resultVersion = saved.version.version;
      }

      this.recordSuccess(run.engine);
      run.status = "SUCCEEDED";
      run.phase = "DONE";
      run.phaseText = "完成";
      run.progressPct = 100;
      run.completedAt = new Date().toISOString();
      run.updatedAt = run.completedAt;
      await this.ideaStore.saveRun(run);

      this.eventBus.publish(run.projectId, "idea.run.completed", {
        runId: run.runId,
        ideaId: run.ideaId,
        stage: run.stage,
        kind: run.kind,
        engine: run.engine,
        modelUsed: run.modelUsed,
        resultVersion: run.resultVersion,
        resultProposalId: run.resultProposalId,
        loadedSkills: run.loadedSkills,
        tokens: run.tokens,
      });
    } catch (err) {
      flushChunk();
      const message = err instanceof Error ? err.message : String(err);
      const isCancelled = signal.aborted || message.startsWith("CANCELLED:");
      if (!isCancelled) {
        this.recordFailure(run.engine);
      }
      run.status = isCancelled ? "CANCELLED" : "FAILED";
      run.phase = "DONE";
      run.phaseText = isCancelled ? "已取消" : "執行失敗";
      run.error = isCancelled ? "使用者已取消任務" : message;
      run.completedAt = new Date().toISOString();
      run.updatedAt = run.completedAt;
      await this.ideaStore.saveRun(run);

      this.eventBus.publish(run.projectId, "idea.run.failed", {
        runId: run.runId,
        ideaId: run.ideaId,
        stage: run.stage,
        kind: run.kind,
        engine: run.engine,
        status: run.status,
        error: run.error,
        canRetryWithOtherEngine: !isCancelled,
      });
    } finally {
      if (chunkTimer) clearTimeout(chunkTimer);
      clearInterval(heartbeatTimer);
      this.singleFlight.delete(sfKey);
      this.abortControllers.delete(run.runId);
      if (slotAcquired) this.releaseEngineSlot(run.engine);
      // 清理隔離暫存工作目錄（保持零殘留）
      await fs.rm(baseWorkRoot, { recursive: true, force: true }).catch(() => {});
    }
  }
}
