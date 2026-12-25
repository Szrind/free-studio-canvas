import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { QuoteResult, StudioError } from "@studio/shared";
import type { AppConfig } from "../config.js";
import { runMediaTool } from "../core/execTool.js";
import type {
  MediaProvider,
  ProviderExecutionResult,
  ProviderProgressCallbacks,
  ResolvedExecutionContext,
  ResolvedMediaRef,
} from "./types.js";
import type { RenoiseMcpClient } from "./renoiseMcpClient.js";

/** Renoise 積分基準換算美金參考匯率（1000 積分 = $20 USD → $0.02 / 積分，供統一安全門檻比對） */
const USD_PER_CREDIT = 0.02;

function parseDurationSec(raw: unknown, fallback = 5): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(1, Math.round(raw));
  if (typeof raw === "string") {
    const m = raw.match(/(\d+(?:\.\d+)?)/);
    if (m) return Math.max(1, Math.round(Number.parseFloat(m[1])));
  }
  return fallback;
}

function guessContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
  };
  return map[ext] || "application/octet-stream";
}

function normalizeRenoiseRef(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/^@/, "");
  if (/^(material|task):[1-9]\d*$/.test(cleaned)) return cleaned;
  if (/^[1-9]\d*$/.test(cleaned)) return `material:${cleaned}`;
  return undefined;
}

function extractInlinePromptRefs(prompt: string): string[] {
  const found = new Set<string>();
  const re = /@((?:material|task):[1-9]\d*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(prompt)) !== null) {
    found.add(m[1]);
  }
  return [...found];
}

function extractUrlsFromText(text: string): string[] {
  const urls: string[] = [];
  const re = /['"]?(https:\/\/[^\s'"]+)['"]?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    urls.push(m[1]);
  }
  return urls;
}

function extractCurlHeaders(curlText: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const re = /-H\s+['"]([^:'"]+):\s*([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(curlText)) !== null) {
    headers[m[1].trim()] = m[2].trim();
  }
  return headers;
}

/**
 * Renoise AI 完整雙模執行器（Phase 3 實戰版）
 * - PROVIDER_MODE=mock：零扣費，呼叫本機 FFmpeg 產出可播放測試檔
 * - PROVIDER_MODE=live：對接官方 Streamable HTTP MCP：
 *   estimate_cost（免費即時積分報價）→ upload_files（自動快取 @material:<ID>）→
 *   create_tasks → wait_tasks → download_results → ffprobe 完整驗證落盤
 */
export class RenoiseProvider implements MediaProvider {
  public readonly name = "renoise";

  constructor(
    private readonly config: AppConfig,
    private readonly client?: RenoiseMcpClient
  ) {}

  private requireClient(): RenoiseMcpClient {
    if (!this.client) {
      throw new StudioError("PROVIDER_ERROR", "Renoise MCP 連線器尚未初始化", 500);
    }
    return this.client;
  }

  private buildTaskPayload(
    ctx: ResolvedExecutionContext,
    refs: ResolvedMediaRef[],
    forQuote: boolean
  ): {
    task: Record<string, unknown>;
    warnings: string[];
    pendingLocalUploads: ResolvedMediaRef[];
  } {
    const warnings: string[] = [];
    const rules = (ctx.preset.rules ?? {}) as Record<string, unknown>;
    const params: Record<string, unknown> = {
      ...(ctx.preset.defaults ?? {}),
      ...ctx.params,
    };

    const isImage = ctx.nodeType === "image_gen";
    const isUpscale = Boolean(rules.durationFromReferenceVideo);
    const pendingLocalUploads = refs.filter((r) => !normalizeRenoiseRef(r.renoiseRef) && Boolean(r.filePath));

    const hasFrameRef = refs.some((r) => r.role === "first_frame" || r.role === "last_frame");
    const hasNonFrameRef = refs.some(
      (r) =>
        r.role === "reference_image" ||
        r.role === "reference_video" ||
        r.role === "reference_audio"
    );

    if (rules.forbidMixingFramesAndRefs && hasFrameRef && hasNonFrameRef) {
      throw new StudioError(
        "VALIDATION_ERROR",
        `Renoise 模型 ${ctx.preset.modelId} 禁止同時混接「首／尾幀」與「參考圖／影片／音訊」，請擇一連線。`,
        400
      );
    }

    if (rules.requireReferenceVideo) {
      const hasVid = refs.some((r) => r.role === "reference_video");
      if (!hasVid) {
        warnings.push(`模型 ${ctx.preset.modelId} 需要連接 1 支參考影片至「影 (ref_videos)」插槽。`);
      }
    }

    // 整理已綁定 @material:<ID> / @task:<ID> 之參考清單
    const references: Array<{ ref: string; role: string }> = [];
    const seenRefs = new Set<string>();

    for (const r of refs) {
      const norm = normalizeRenoiseRef(r.renoiseRef);
      if (norm && !seenRefs.has(`${norm}:${r.role}`)) {
        seenRefs.add(`${norm}:${r.role}`);
        references.push({ ref: norm, role: r.role });
      }
    }

    // 若使用者直接在提示詞寫入 @material:<ID> / @task:<ID>，自動補掛進 references 避免報錯
    const inlineRefs = extractInlinePromptRefs(ctx.prompt);
    for (const inlineRef of inlineRefs) {
      const alreadyIncluded = references.some((item) => item.ref === inlineRef);
      if (!alreadyIncluded) {
        references.push({ ref: inlineRef, role: "reference_image" });
      }
    }

    const task: Record<string, unknown> = {
      kind: isImage ? "image" : "video",
      model: ctx.preset.modelId,
      prompt: ctx.prompt.trim() || (isUpscale ? "" : "cinematic film frame"),
    };

    if (!isImage && !isUpscale) {
      const rawDur = params.duration;
      if (rawDur === -1 || rawDur === "Auto" || rawDur === "auto") {
        task.duration = -1;
      } else {
        task.duration = parseDurationSec(rawDur, 5);
      }
    }

    // 解析度（Renoise 生圖為小寫 1k/2k/4k，影片為 480p/720p/1080p）
    if (params.resolution) {
      let resStr = String(params.resolution);
      if (isImage) resStr = resStr.toLowerCase();
      if (
        ctx.preset.supportedResolutions &&
        ctx.preset.supportedResolutions.length > 0 &&
        !ctx.preset.supportedResolutions.includes(resStr)
      ) {
        const fallback = ctx.preset.supportedResolutions[0];
        warnings.push(
          `模型 ${ctx.preset.modelId} 不支援 ${resStr}，已自動調整為 ${fallback}。`
        );
        resStr = fallback;
      }
      task.resolution = resStr;
    }

    // 比例（frameModeOmitsRatio 規則：有首／尾幀或畫質超分時須省略 ratio）
    const omitRatio = isUpscale || (Boolean(rules.frameModeOmitsRatio) && hasFrameRef);
    if (!omitRatio && params.aspect_ratio && String(params.aspect_ratio) !== "auto") {
      task.ratio = String(params.aspect_ratio);
    }

    // 原生音畫同步
    if (!isImage && !isUpscale && params.audio !== undefined) {
      task.audioGeneration = params.audio !== false;
    }

    if (references.length > 0) {
      task.references = references;
    }

    // 報價階段若仍有未上傳的本地參考影片，依官方 schema 標記 hasVideoReference 讓報價準確
    if (forQuote && pendingLocalUploads.some((r) => r.role === "reference_video")) {
      task.hasVideoReference = true;
    }

    if (pendingLocalUploads.length > 0) {
      warnings.push(
        `有 ${pendingLocalUploads.length} 個本地素材尚未綁定 Renoise @material:<ID>；正式執行時將自動上傳並快取 ID（之後免重傳）。`
      );
    }

    if (!isImage && !isUpscale && ctx.preset.modelId.startsWith("happywan") && params.resolution !== "480p") {
      warnings.push(
        `目前為 ${String(params.resolution || "720p")}；HappyWan 建議先跑 480p 初稿驗收運鏡，滿意再升 720p 或用 Starlight 2.7 超分更省積分。`
      );
    }

    if (!ctx.prompt.trim() && !isUpscale) {
      warnings.push("提示詞為空，建議連接提示詞節點並填入導演提示詞。");
    }

    return { task, warnings, pendingLocalUploads };
  }

  private estimateLocalCredits(ctx: ResolvedExecutionContext): number {
    const pricing = ctx.preset.pricing;
    if (!pricing) return 0;
    if (pricing.unit === "credits_per_image" || pricing.unit === "credits") {
      return Number((pricing.estimatedUsd ?? 10).toFixed(1));
    }
    if (pricing.unit === "credits_per_second" && pricing.usdPerSecByResolution) {
      const res = String(ctx.params?.resolution || "480p");
      const rate = pricing.usdPerSecByResolution[res] ?? 9;
      const secs = parseDurationSec(ctx.params?.duration, 10);
      return Number((rate * secs).toFixed(1));
    }
    return 0;
  }

  async quote(ctx: ResolvedExecutionContext): Promise<QuoteResult> {
    const refs = ctx.resolvedRefs ?? [];
    const { task, warnings } = this.buildTaskPayload(ctx, refs, true);

    if (this.config.providerMode === "mock") {
      const estCredits = this.estimateLocalCredits(ctx);
      return {
        projectId: ctx.projectId,
        nodeId: ctx.nodeId,
        nodeType: ctx.nodeType,
        provider: this.name,
        presetId: ctx.preset.id,
        modelId: ctx.preset.modelId,
        providerMode: "mock",
        estimatedUsd: Number((estCredits * USD_PER_CREDIT).toFixed(4)),
        estimatedCredits: estCredits,
        pricingSource: "mock",
        resolvedPrompt: ctx.prompt,
        resolvedInputs: {
          firstFramePath: ctx.firstFramePath,
          endFramePath: ctx.endFramePath,
          refImagePaths: ctx.refImagePaths,
          refVideoPaths: ctx.refVideoPaths,
          refAudioPaths: ctx.refAudioPaths,
        },
        resolvedParams: task,
        warnings: [
          ...warnings,
          "目前為 MOCK 零扣費模式；切換為 LIVE 後將呼叫 Renoise 官方 estimate_cost 即時回報精準積分。",
        ],
      };
    }

    const client = this.requireClient();
    const res = await client.callToolDetailed("estimate_cost", { tasks: [task] });

    let estimatedCredits = this.estimateLocalCredits(ctx);
    let balanceCredits: number | undefined;
    let sufficient = true;

    if (res.structured) {
      if (typeof res.structured.estimatedCredit === "number") {
        estimatedCredits = res.structured.estimatedCredit;
      }
      if (typeof res.structured.balance === "number") {
        balanceCredits = res.structured.balance;
      }
      if (res.structured.sufficient === false) {
        sufficient = false;
      }
    } else if (res.rawText) {
      const mTotal = res.rawText.match(/Total:\s*([\d.]+)\s*credits/i);
      if (mTotal) estimatedCredits = Number.parseFloat(mTotal[1]);
      const mBal = res.rawText.match(/Balance:\s*([\d.]+)\s*credits/i);
      if (mBal) balanceCredits = Number.parseFloat(mBal[1]);
    }

    if (!sufficient) {
      warnings.unshift(
        `⚠️ Renoise 餘額不足！本次預估 ${estimatedCredits} 積分，目前餘額 ${balanceCredits ?? 0} 積分。`
      );
    }

    return {
      projectId: ctx.projectId,
      nodeId: ctx.nodeId,
      nodeType: ctx.nodeType,
      provider: this.name,
      presetId: ctx.preset.id,
      modelId: ctx.preset.modelId,
      providerMode: "live",
      estimatedUsd: Number((estimatedCredits * USD_PER_CREDIT).toFixed(4)),
      estimatedCredits,
      balanceCredits,
      pricingSource: "renoise_estimate_api",
      resolvedPrompt: ctx.prompt,
      resolvedInputs: {
        firstFramePath: ctx.firstFramePath,
        endFramePath: ctx.endFramePath,
        refImagePaths: ctx.refImagePaths,
        refVideoPaths: ctx.refVideoPaths,
        refAudioPaths: ctx.refAudioPaths,
      },
      resolvedParams: task,
      warnings,
    };
  }

  /**
   * 將單一本地檔案以 Renoise 官方兩步協議上傳，並回傳標準 `material:<ID>`
   */
  private async uploadLocalFileAsMaterial(localFilePath: string): Promise<string> {
    const client = this.requireClient();
    const buf = await fsp.readFile(localFilePath);
    const size = buf.byteLength;
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const contentType = guessContentType(localFilePath);

    // 第 1 步：宣告檔案資訊（若 Renoise 雲端已有相同 sha256 會直接回傳現有 material ID，零重傳）
    const step1 = await client.callToolDetailed("upload_files", {
      files: [
        {
          path: localFilePath,
          contentType,
          size,
          sha256,
          scope: "user",
        },
      ],
    });

    const immediateRef = this.extractFirstMaterialRef(step1.structured, step1.rawText);
    if (immediateRef) {
      return immediateRef;
    }

    // 擷取 uploadId 與預簽章上傳 URL
    let uploadId: string | undefined;
    let putUrl: string | undefined;
    let putHeaders: Record<string, string> = { "Content-Type": contentType };

    const st = step1.structured;
    if (st) {
      const uploads = Array.isArray(st.uploads)
        ? (st.uploads as Array<Record<string, unknown>>)
        : [];
      if (uploads.length > 0) {
        const first = uploads[0];
        if (typeof first.uploadId === "string") uploadId = first.uploadId;
        if (typeof first.url === "string") putUrl = first.url;
        else if (typeof first.putUrl === "string") putUrl = first.putUrl;
        else if (typeof first.uploadUrl === "string") putUrl = first.uploadUrl;
        if (first.headers && typeof first.headers === "object") {
          putHeaders = {
            ...putHeaders,
            ...(first.headers as Record<string, string>),
          };
        }
      }
      if (!uploadId && Array.isArray(st.uploadIds) && typeof st.uploadIds[0] === "string") {
        uploadId = st.uploadIds[0];
      }
      if (!putUrl && typeof st.curl === "string") {
        putUrl = extractUrlsFromText(st.curl)[0];
        putHeaders = { ...putHeaders, ...extractCurlHeaders(st.curl) };
      }
    }

    if (!putUrl && step1.rawText) {
      putUrl = extractUrlsFromText(step1.rawText)[0];
      putHeaders = { ...putHeaders, ...extractCurlHeaders(step1.rawText) };
    }
    if (!uploadId && step1.rawText) {
      const mId = step1.rawText.match(/uploadIds["']?\s*[:=]\s*\[?\s*["']([^"'\]]+)["']/i);
      if (mId) uploadId = mId[1];
    }

    if (!putUrl || !uploadId) {
      throw new StudioError(
        "PROVIDER_ERROR",
        `無法解析 Renoise upload_files 預簽章上傳資訊：${step1.rawText.slice(0, 300)}`,
        502
      );
    }

    // 以原生 Node.js fetch PUT 直傳檔案至預簽章儲存空間（零 shell 風險）
    const putRes = await fetch(putUrl, {
      method: "PUT",
      headers: putHeaders,
      body: buf,
    });
    if (!putRes.ok) {
      const errText = await putRes.text().catch(() => "");
      throw new StudioError(
        "PROVIDER_ERROR",
        `上傳素材至 Renoise 雲端失敗 (${putRes.status})：${errText.slice(0, 200)}`,
        502
      );
    }

    // 第 2 步：註冊已上傳檔案取得永久 material:<ID>
    const step2 = await client.callToolDetailed("upload_files", {
      uploadIds: [uploadId],
    });
    const finalRef = this.extractFirstMaterialRef(step2.structured, step2.rawText);
    if (!finalRef) {
      throw new StudioError(
        "PROVIDER_ERROR",
        `Renoise 註冊素材完成但未回傳 material ID：${step2.rawText.slice(0, 300)}`,
        502
      );
    }
    return finalRef;
  }

  private extractFirstMaterialRef(
    structured: Record<string, unknown> | null,
    rawText: string
  ): string | undefined {
    if (structured) {
      const lists = [structured.materials, structured.items, structured.results];
      for (const candidate of lists) {
        if (Array.isArray(candidate) && candidate.length > 0) {
          const first = candidate[0];
          if (typeof first === "string") {
            const norm = normalizeRenoiseRef(first);
            if (norm) return norm;
          } else if (first && typeof first === "object") {
            const obj = first as Record<string, unknown>;
            const raw = obj.ref ?? obj.materialRef ?? obj.materialId ?? obj.id;
            if (typeof raw === "number" && raw > 0) return `material:${raw}`;
            if (typeof raw === "string") {
              const norm = normalizeRenoiseRef(raw);
              if (norm) return norm;
            }
          }
        }
      }
    }
    const match = rawText.match(/material:([1-9]\d*)/i);
    if (match) return `material:${match[1]}`;
    return undefined;
  }

  private async executeMock(
    ctx: ResolvedExecutionContext,
    callbacks: ProviderProgressCallbacks
  ): Promise<ProviderExecutionResult> {
    await fsp.mkdir(ctx.outputDir, { recursive: true });
    await callbacks.onQueued?.(`mock_renoise_${ctx.takeId}`);
    await callbacks.onProgress?.(35);

    const estCredits = this.estimateLocalCredits(ctx);

    if (ctx.nodeType === "image_gen") {
      const outPath = path.join(ctx.outputDir, `${ctx.takeId}.png`);
      await runMediaTool(this.config.ffmpegPath, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=0x1e1b2e:s=1260x540:d=1",
        "-frames:v",
        "1",
        outPath,
      ]);
      await callbacks.onProgress?.(100);
      return {
        outputPath: outPath,
        mediaType: "image",
        providerJobId: `mock_renoise_${ctx.takeId}`,
        resolution: String(ctx.params.resolution || "1k"),
        actualCostCredits: estCredits,
        actualCostUsd: Number((estCredits * USD_PER_CREDIT).toFixed(4)),
      };
    }

    const durationSec = Math.min(4, Math.max(2, parseDurationSec(ctx.params.duration, 3)));
    const outPath = path.join(ctx.outputDir, `${ctx.takeId}.mp4`);
    await runMediaTool(this.config.ffmpegPath, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=840x360:rate=24:duration=${durationSec}`,
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:sample_rate=48000:duration=${durationSec}`,
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      outPath,
    ]);
    await callbacks.onProgress?.(100);
    return {
      outputPath: outPath,
      mediaType: "video",
      providerJobId: `mock_renoise_${ctx.takeId}`,
      durationSec,
      resolution: String(ctx.params.resolution || "480p"),
      actualCostCredits: estCredits,
      actualCostUsd: Number((estCredits * USD_PER_CREDIT).toFixed(4)),
    };
  }

  async execute(
    ctx: ResolvedExecutionContext,
    callbacks: ProviderProgressCallbacks
  ): Promise<ProviderExecutionResult> {
    if (this.config.providerMode === "mock") {
      return this.executeMock(ctx, callbacks);
    }

    await fsp.mkdir(ctx.outputDir, { recursive: true });
    const client = this.requireClient();

    // 1. 確保所有連線的本地素材都已拿到 Renoise material:<ID>（已有 ID 則直接複用零上傳）
    const resolvedRefs: ResolvedMediaRef[] = [];
    const inputRefs = ctx.resolvedRefs ?? [];
    for (let i = 0; i < inputRefs.length; i++) {
      const ref = { ...inputRefs[i] };
      if (!normalizeRenoiseRef(ref.renoiseRef) && ref.filePath) {
        await callbacks.onProgress?.(8 + Math.min(7, i * 2), "正在上傳本地素材至 Renoise");
        const newMatRef = await this.uploadLocalFileAsMaterial(ref.filePath);
        ref.renoiseRef = newMatRef;
        await callbacks.onCacheRenoiseMaterial?.(ref.sourceNodeId, newMatRef);
      }
      resolvedRefs.push(ref);
    }

    const { task } = this.buildTaskPayload(ctx, resolvedRefs, false);
    task.label = `${ctx.preset.displayName.slice(0, 32)} (${ctx.takeId})`.slice(0, 48);
    task.idempotencyKey = `studio_${ctx.projectId}_${ctx.nodeId}_${ctx.takeId}_${Date.now()}`.slice(
      0,
      120
    );

    // 2. 正式送出 create_tasks（已過網頁二次確認或待審核閘門）
    await callbacks.onProgress?.(15, "已送出至 Renoise 算力佇列");
    const created = await client.callToolDetailed("create_tasks", { tasks: [task] });

    let taskId: number | undefined;
    if (created.structured) {
      const tasks = Array.isArray(created.structured.tasks)
        ? (created.structured.tasks as Array<Record<string, unknown>>)
        : [];
      const firstId = tasks[0]?.taskId ?? tasks[0]?.id ?? created.structured.taskId;
      if (typeof firstId === "number" && firstId > 0) taskId = firstId;
    }
    if (!taskId && created.rawText) {
      const m = created.rawText.match(/(?:task:|#)(\d+)/i);
      if (m) taskId = Number.parseInt(m[1], 10);
    }
    if (!taskId) {
      throw new StudioError(
        "PROVIDER_ERROR",
        `Renoise create_tasks 未回傳有效 taskId：${created.rawText.slice(0, 300)}`,
        502
      );
    }

    const taskRef = `task:${taskId}`;
    await callbacks.onQueued?.(taskRef);

    // 3. 輪詢等待任務完成並下載驗檔落盤
    return this.waitAndDownloadTask(
      taskId,
      ctx.nodeType === "image_gen" ? "image" : "video",
      ctx.outputDir,
      ctx.takeId,
      String(task.resolution || ""),
      callbacks
    );
  }

  private async waitAndDownloadTask(
    taskId: number,
    expectedMediaType: "image" | "video",
    outputDir: string,
    takeId: string,
    fallbackResolution: string,
    callbacks: ProviderProgressCallbacks
  ): Promise<ProviderExecutionResult> {
    const client = this.requireClient();
    let creditsCharged: number | undefined;

    // 最多等待約 35 分鐘（HappyWan 45s 長鏡需較長算力時間；每次 waitSeconds=30，共 70 輪）
    for (let attempt = 0; attempt < 70; attempt++) {
      const waitRes = await client.callToolDetailed("wait_tasks", {
        taskIds: [taskId],
        waitSeconds: 30,
      });

      const tasks = Array.isArray(waitRes.structured?.tasks)
        ? (waitRes.structured!.tasks as Array<Record<string, unknown>>)
        : [];
      const t = tasks.find((x) => Number(x.taskId) === taskId) ?? tasks[0];
      const status = String(t?.status || "").toLowerCase();
      const done = Boolean(waitRes.structured?.done) || status === "completed";

      if (typeof t?.creditsCharged === "number") {
        creditsCharged = t.creditsCharged;
      }

      if (status === "failed" || status === "error" || status === "cancelled") {
        const reason =
          (typeof t?.error === "string" && t.error) ||
          (typeof t?.message === "string" && t.message) ||
          waitRes.rawText;
        throw new StudioError(
          "PROVIDER_ERROR",
          `Renoise 任務 #${taskId} 執行失敗 (${status})：${reason}`,
          502
        );
      }

      if (done || status === "completed" || /completed/i.test(waitRes.rawText)) {
        break;
      }

      const pct = Math.min(89, 20 + attempt * 2);
      await callbacks.onProgress?.(pct, `Renoise 算力渲染中 (${status || "processing"})`);

      if (attempt === 69) {
        throw new StudioError(
          "PROVIDER_ERROR",
          `Renoise 任務 #${taskId} 等待逾時（超過 35 分鐘），請至 Renoise 網頁檢視進度。`,
          504
        );
      }
    }

    // 4. 取得預簽章下載網址並以 Node.js fetch 串流落盤
    await callbacks.onDownloading?.();
    const dl = await client.callToolDetailed("download_results", { taskIds: [taskId] });
    const curlStr =
      (dl.structured && typeof dl.structured.curl === "string" ? dl.structured.curl : "") ||
      dl.rawText;
    const downloadUrl = extractUrlsFromText(curlStr)[0];
    if (!downloadUrl) {
      throw new StudioError(
        "PROVIDER_ERROR",
        `Renoise download_results 未回傳有效下載網址：${dl.rawText.slice(0, 300)}`,
        502
      );
    }

    const files = Array.isArray(dl.structured?.files)
      ? (dl.structured!.files as Array<{ filename?: string }>)
      : [];
    const suggestedName = files[0]?.filename || "";
    const suggestedExt = path.extname(suggestedName).toLowerCase();
    const defaultExt = expectedMediaType === "image" ? ".png" : ".mp4";
    const finalExt = suggestedExt || defaultExt;
    const finalMediaType: "image" | "video" | "audio" =
      finalExt === ".wav" || finalExt === ".mp3"
        ? "audio"
        : finalExt === ".png" || finalExt === ".jpg" || finalExt === ".jpeg" || finalExt === ".webp"
        ? "image"
        : "video";

    await fsp.mkdir(outputDir, { recursive: true });
    const outPath = path.join(outputDir, `${takeId}${finalExt}`);
    const fileRes = await fetch(downloadUrl);
    if (!fileRes.ok) {
      throw new StudioError(
        "PROVIDER_ERROR",
        `下載 Renoise 成品檔失敗 (${fileRes.status})`,
        502
      );
    }
    const arrBuf = await fileRes.arrayBuffer();
    if (arrBuf.byteLength < 256) {
      throw new StudioError("PROVIDER_ERROR", "下載到的 Renoise 成品檔過小或損毀", 502);
    }
    await fsp.writeFile(outPath, Buffer.from(arrBuf));

    // 5. 若為影片，執行 ffprobe 完整性與真實時長／解析度驗證
    let durationSec: number | undefined;
    let resolution = fallbackResolution || undefined;
    if (finalMediaType === "video") {
      try {
        const { stdout } = await runMediaTool(this.config.ffprobePath, [
          "-v",
          "error",
          "-print_format",
          "json",
          "-show_format",
          "-show_streams",
          outPath,
        ]);
        const meta = JSON.parse(stdout) as {
          format?: { duration?: string };
          streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
        };
        const vStream = meta.streams?.find((s) => s.codec_type === "video");
        if (!vStream) {
          throw new Error("ffprobe 未偵測到有效視訊軌");
        }
        if (meta.format?.duration) {
          durationSec = Number(Number.parseFloat(meta.format.duration).toFixed(2));
        }
        if (vStream.width && vStream.height) {
          resolution = `${vStream.width}x${vStream.height}`;
        }
      } catch (err) {
        throw new StudioError(
          "MEDIA_TOOL_ERROR",
          `Renoise 影片落盤驗證失敗：${err instanceof Error ? err.message : String(err)}`,
          502
        );
      }
    }

    await callbacks.onProgress?.(100);
    return {
      outputPath: outPath,
      mediaType: finalMediaType,
      providerJobId: `task:${taskId}`,
      renoiseTaskId: `task:${taskId}`,
      durationSec,
      resolution,
      actualCostCredits: creditsCharged,
      actualCostUsd:
        typeof creditsCharged === "number"
          ? Number((creditsCharged * USD_PER_CREDIT).toFixed(4))
          : undefined,
    };
  }

  async pollExisting(
    providerJobId: string,
    _modelId: string,
    outputPath: string,
    callbacks: ProviderProgressCallbacks
  ): Promise<ProviderExecutionResult> {
    const m = providerJobId.match(/(\d+)/);
    if (!m) {
      throw new StudioError("VALIDATION_ERROR", `無效的 Renoise 任務 ID：${providerJobId}`, 400);
    }
    const taskId = Number.parseInt(m[1], 10);
    const outputDir = path.dirname(outputPath);
    const takeId = path.basename(outputPath, path.extname(outputPath));
    const expectedMediaType = /\.(png|jpg|jpeg|webp)$/i.test(outputPath) ? "image" : "video";
    return this.waitAndDownloadTask(taskId, expectedMediaType, outputDir, takeId, "", callbacks);
  }
}
