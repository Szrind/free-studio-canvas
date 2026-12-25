import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { QuoteResult, StudioError } from "@studio/shared";
import type { AppConfig } from "../config.js";
import { runMediaTool } from "../core/execTool.js";
import type {
  MediaProvider,
  ProviderExecutionResult,
  ProviderProgressCallbacks,
  ResolvedExecutionContext,
} from "./types.js";

function parseDurationSec(raw: unknown, fallback = 5): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(1, raw);
  if (typeof raw === "string") {
    const m = raw.match(/(\d+(?:\.\d+)?)/);
    if (m) return Math.max(1, Number.parseFloat(m[1]));
  }
  return fallback;
}

function guessMime(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".mov") return "video/quicktime";
  if (ext === ".wav") return "audio/wav";
  if (ext === ".mp3") return "audio/mpeg";
  return "application/octet-stream";
}

async function fileToDataUri(filePath: string): Promise<string> {
  const buf = await fs.readFile(filePath);
  return `data:${guessMime(filePath)};base64,${buf.toString("base64")}`;
}

function formatVeniceError(endpoint: string, status: number, rawBody: string, modelId: string): string {
  const snippet = rawBody.slice(0, 400);
  if (/safety|moderation|nsfw|policy|blocked|content/i.test(snippet) && /seedance/i.test(modelId)) {
    return `Venice ${endpoint} 遭到軟審核攔截 (${status})：${snippet}。\n💡 建議將此節點切換為「Wan 3.0 R2V」或「HappyWan R2V」重試。`;
  }
  return `Venice ${endpoint} 請求失敗 (${status})：${snippet}`;
}

/**
 * Venice AI 完整實戰適配器（Phase 2 校準版）
 * - PROVIDER_MODE=mock：零扣費，以 FFmpeg 產出真實可播測試媒體
 * - PROVIDER_MODE=live：對接 /image/generate、/image/multi-edit、/image/upscale、/video/quote|queue|retrieve|complete
 *   並於落盤後以 ffprobe 驗證影片無損才呼叫 /video/complete 清除雲端暫存。
 */
export class VeniceProvider implements MediaProvider {
  public readonly name = "venice";

  constructor(private readonly config: AppConfig) {}

  private validateRules(ctx: ResolvedExecutionContext): {
    sanitizedParams: Record<string, unknown>;
    warnings: string[];
  } {
    const warnings: string[] = [];
    const params: Record<string, unknown> = {
      ...(ctx.preset.defaults ?? {}),
      ...ctx.params,
    };
    const rules = (ctx.preset.rules ?? {}) as Record<string, unknown>;

    // 1. 解析度白名單自動校準（避免 Flash 模型傳 1080p 觸發 400）
    if (
      ctx.nodeType === "video_gen" &&
      ctx.preset.supportedResolutions &&
      ctx.preset.supportedResolutions.length > 0 &&
      params.resolution
    ) {
      const resStr = String(params.resolution);
      if (!ctx.preset.supportedResolutions.includes(resStr)) {
        const fallback = ctx.preset.supportedResolutions[0];
        warnings.push(
          `模型 ${ctx.preset.modelId} 不支援 ${resStr}（僅支援 ${ctx.preset.supportedResolutions.join("/")}），已自動調整為 ${fallback}。`
        );
        params.resolution = fallback;
      }
    }

    // 2. 不接受 aspect_ratio 的模型（如 Seedance I2V / Edit）自動移除避免 400
    if (rules.omitAspectRatio && "aspect_ratio" in params) {
      delete params.aspect_ratio;
    }

    // 3. Seedance vs Wan/HappyWan 雙軌防呆
    if (typeof rules.requireOmniReferenceTaskType === "string") {
      if (!params.omni_reference_task_type) {
        params.omni_reference_task_type = rules.requireOmniReferenceTaskType;
        warnings.push(
          `已自動補齊 Seedance 必要欄位 omni_reference_task_type="${rules.requireOmniReferenceTaskType}"`
        );
      }
    }
    if (rules.forbidOmniReferenceTaskType && "omni_reference_task_type" in params) {
      delete params.omni_reference_task_type;
      warnings.push(`${ctx.preset.modelId} 須省略 omni_reference_task_type，已自動剔除。`);
    }
    if (
      rules.forbidMixingFirstFrameAndRefImages &&
      ctx.firstFramePath &&
      ctx.refImagePaths.length > 0
    ) {
      throw new StudioError(
        "VALIDATION_ERROR",
        `模型 ${ctx.preset.modelId} 禁止同時混接首幀 (first_frame) 與多圖參考 (ref_images)，請擇一連線。`,
        400
      );
    }
    if (rules.forbidEndFrameWithoutFirstFrame && ctx.endFramePath && !ctx.firstFramePath) {
      throw new StudioError(
        "VALIDATION_ERROR",
        `模型 ${ctx.preset.modelId} 禁止只傳尾幀而不傳首幀。`,
        400
      );
    }
    if (
      rules.requireBaseImage &&
      ctx.nodeType === "image_gen" &&
      ctx.refImagePaths.length === 0 &&
      !ctx.firstFramePath
    ) {
      warnings.push(
        `此編輯模型 (${ctx.preset.modelId}) 需要至少連接 1 張參考底圖至「圖 (ref_images)」插槽。`
      );
    }
    if (
      typeof rules.recommendedMaxRefImages === "number" &&
      ctx.refImagePaths.length > rules.recommendedMaxRefImages
    ) {
      warnings.push(
        `參考圖張數 (${ctx.refImagePaths.length}) 超過實戰建議上限 ${rules.recommendedMaxRefImages} 張，建議先以 seedream-v5-5-edit 合圖減負以免串臉。`
      );
    }
    if (
      ctx.nodeType === "video_gen" &&
      params.resolution &&
      params.resolution !== "480p" &&
      ctx.preset.supportedResolutions?.includes("480p")
    ) {
      warnings.push(
        `目前解析度為 ${String(params.resolution)}；建議先跑 480p 初稿驗收動態與節奏再升檔省預算。`
      );
    }
    if (!ctx.prompt.trim()) {
      warnings.push("提示詞為空，建議連線至提示詞節點並填入由導演系統編譯之內容。");
    }

    return { sanitizedParams: params, warnings };
  }

  private estimateLocalUsd(
    ctx: ResolvedExecutionContext,
    params: Record<string, unknown>
  ): number {
    const pricing = ctx.preset.pricing;
    if (!pricing) return 0;
    if (pricing.unit === "per_image") {
      return Number((pricing.estimatedUsd ?? 0.04).toFixed(4));
    }
    if (pricing.unit === "per_second" && pricing.usdPerSecByResolution) {
      const res = String(params.resolution || "480p");
      const perSec = pricing.usdPerSecByResolution[res] ?? 0.088;
      const secs = parseDurationSec(params.duration, 5);
      return Number((perSec * secs).toFixed(4));
    }
    return Number((pricing.estimatedUsd ?? 0).toFixed(4));
  }

  async quote(ctx: ResolvedExecutionContext): Promise<QuoteResult> {
    const { sanitizedParams, warnings } = this.validateRules(ctx);
    let estimatedUsd = this.estimateLocalUsd(ctx, sanitizedParams);
    let pricingSource: QuoteResult["pricingSource"] =
      this.config.providerMode === "mock" ? "mock" : "preset_estimate";

    // 若已設定 VENICE_API_KEY 且為影片節點，向 Venice /video/quote 查詢免費即時官方報價
    if (this.config.veniceApiKey && ctx.nodeType === "video_gen") {
      try {
        const quoteBody: Record<string, unknown> = {
          model: ctx.preset.modelId,
          duration: String(sanitizedParams.duration || "5s"),
          resolution: String(sanitizedParams.resolution || "480p"),
          audio: Boolean(sanitizedParams.audio ?? true),
        };
        if (sanitizedParams.aspect_ratio) {
          quoteBody.aspect_ratio = String(sanitizedParams.aspect_ratio);
        }

        const res = await fetch(`${this.config.veniceBaseUrl}/video/quote`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.config.veniceApiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(quoteBody),
        });
        if (res.ok) {
          const data = (await res.json()) as { quote?: number; price?: number };
          const q = data.quote ?? data.price;
          if (typeof q === "number" && Number.isFinite(q)) {
            estimatedUsd = Number(q.toFixed(4));
            pricingSource = "venice_quote_api";
          }
        } else {
          const errTxt = await res.text();
          warnings.push(`Venice /video/quote 回傳 ${res.status}（暫以預設單價表估算）：${errTxt.slice(0, 140)}`);
        }
      } catch {
        warnings.push("無法連線 Venice /video/quote，暫以 presets.json 估價表回退。");
      }
    }

    if (this.config.providerMode === "mock") {
      warnings.push("目前為免費模擬模式 (MOCK)，核准後將以 FFmpeg 產出測試媒體，不會消耗 Venice 餘額。");
    }

    return {
      projectId: ctx.projectId,
      nodeId: ctx.nodeId,
      nodeType: ctx.nodeType,
      provider: this.name,
      presetId: ctx.preset.id,
      modelId: ctx.preset.modelId,
      providerMode: this.config.providerMode,
      estimatedUsd,
      pricingSource,
      resolvedPrompt: ctx.prompt,
      resolvedInputs: {
        firstFramePath: ctx.firstFramePath,
        endFramePath: ctx.endFramePath,
        refImagePaths: ctx.refImagePaths,
        refVideoPaths: ctx.refVideoPaths,
        refAudioPaths: ctx.refAudioPaths,
      },
      resolvedParams: sanitizedParams,
      warnings,
    };
  }

  async execute(
    ctx: ResolvedExecutionContext,
    callbacks: ProviderProgressCallbacks
  ): Promise<ProviderExecutionResult> {
    const { sanitizedParams } = this.validateRules(ctx);
    await fs.mkdir(ctx.outputDir, { recursive: true });

    if (this.config.providerMode === "mock") {
      return this.executeMock(ctx, sanitizedParams, callbacks);
    }

    if (!this.config.veniceApiKey) {
      throw new StudioError(
        "PROVIDER_ERROR",
        "已啟用正式扣費模式 (LIVE)，但 VPS .env 尚未設定 VENICE_API_KEY。",
        502
      );
    }

    if (ctx.nodeType === "image_gen") {
      return this.executeLiveImage(ctx, sanitizedParams, callbacks);
    }
    return this.executeLiveVideo(ctx, sanitizedParams, callbacks);
  }

  private async executeMock(
    ctx: ResolvedExecutionContext,
    params: Record<string, unknown>,
    callbacks: ProviderProgressCallbacks
  ): Promise<ProviderExecutionResult> {
    const mockJobId = `mock_${randomUUID().slice(0, 8)}`;
    await callbacks.onQueued?.(mockJobId);
    await callbacks.onProgress?.(25, "Mock 任務初始化");

    if (ctx.nodeType === "image_gen") {
      const outPath = path.join(ctx.outputDir, `${ctx.takeId}.png`);
      await runMediaTool(this.config.ffmpegPath, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=1280x548:rate=1",
        "-frames:v",
        "1",
        outPath,
      ]);
      await callbacks.onProgress?.(100, "Mock 生圖完成");
      return {
        outputPath: outPath,
        mediaType: "image",
        providerJobId: mockJobId,
        resolution: "1280x548",
        actualCostUsd: 0,
      };
    }

    const durationSec = Math.min(4, parseDurationSec(params.duration, 3));
    const outPath = path.join(ctx.outputDir, `${ctx.takeId}.mp4`);
    await callbacks.onProgress?.(55, "Mock FFmpeg 合成試片中");

    await runMediaTool(this.config.ffmpegPath, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=854x480:rate=24:duration=${durationSec}`,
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

    await callbacks.onDownloading?.();
    await callbacks.onProgress?.(100, "Mock 生片落盤完成");

    return {
      outputPath: outPath,
      mediaType: "video",
      providerJobId: mockJobId,
      durationSec,
      resolution: String(params.resolution || "480p"),
      actualCostUsd: 0,
    };
  }

  private async probeOutputVideo(
    filePath: string
  ): Promise<{ durationSec?: number; resolution?: string }> {
    const { stdout } = await runMediaTool(this.config.ffprobePath, [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ]);
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
    };
    const vStream = parsed.streams?.find((s) => s.codec_type === "video");
    if (!vStream || !vStream.width || !vStream.height) {
      throw new StudioError("MEDIA_TOOL_ERROR", "下載後的影片檔未包含有效視訊流（檔案可能損毀）", 502);
    }
    const dur = Number.parseFloat(parsed.format?.duration || "0");
    return {
      durationSec: Number.isFinite(dur) && dur > 0 ? Number(dur.toFixed(2)) : undefined,
      resolution: `${vStream.width}x${vStream.height}`,
    };
  }

  private async executeLiveImage(
    ctx: ResolvedExecutionContext,
    params: Record<string, unknown>,
    callbacks: ProviderProgressCallbacks
  ): Promise<ProviderExecutionResult> {
    await callbacks.onProgress?.(20, "送出 Venice 生圖請求");
    const ext = String(params.output_format || "png") === "webp" ? "webp" : "png";
    const outPath = path.join(ctx.outputDir, `${ctx.takeId}.${ext}`);

    const allEditImages = [
      ...(ctx.firstFramePath ? [ctx.firstFramePath] : []),
      ...ctx.refImagePaths,
    ];

    // 1. 高畫質放大 (/image/upscale)
    if (ctx.preset.mode === "upscale") {
      if (allEditImages.length === 0) {
        throw new StudioError("VALIDATION_ERROR", "放大模式需要連接 1 張來源圖片", 400);
      }
      const b64 = (await fs.readFile(allEditImages[0])).toString("base64");
      const res = await fetch(`${this.config.veniceBaseUrl}/image/upscale`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.config.veniceApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          image: b64,
          scale: Number(params.scale ?? 2),
          enhance: true,
          enhanceCreativity: Number(params.creativity ?? 0.15),
        }),
      });
      if (!res.ok) {
        throw new StudioError(
          "PROVIDER_ERROR",
          formatVeniceError("/image/upscale", res.status, await res.text(), ctx.preset.modelId),
          502
        );
      }
      await callbacks.onDownloading?.();
      await fs.writeFile(outPath, Buffer.from(await res.arrayBuffer()));
      return { outputPath: outPath, mediaType: "image" };
    }

    // 2. 多圖合圖／編輯 (/image/multi-edit)
    if (ctx.preset.mode === "multi_edit" || ctx.preset.mode === "edit") {
      if (allEditImages.length === 0) {
        throw new StudioError(
          "VALIDATION_ERROR",
          `模型 ${ctx.preset.modelId} 為編輯/合圖模型，請至少將 1 張底圖連接至「圖 (ref_images)」插槽。`,
          400
        );
      }
      const images = await Promise.all(allEditImages.map((p) => fileToDataUri(p)));
      const payload: Record<string, unknown> = {
        modelId: ctx.preset.modelId,
        prompt: ctx.prompt,
        images,
        enhance_prompt: Boolean(params.enhance_prompt ?? false),
        output_format: ext,
      };
      if (params.aspect_ratio && params.aspect_ratio !== "auto") {
        payload.aspect_ratio = String(params.aspect_ratio);
      }

      const payloadBytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
      if (payloadBytes > 31 * 1024 * 1024) {
        throw new StudioError(
          "PAYLOAD_TOO_LARGE",
          `多圖編輯請求體達 ${(payloadBytes / 1024 / 1024).toFixed(1)} MiB，接近 Venice 32 MiB 上限，請縮小參考圖體積。`,
          413
        );
      }

      const res = await fetch(`${this.config.veniceBaseUrl}/image/multi-edit`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.config.veniceApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        throw new StudioError(
          "PROVIDER_ERROR",
          formatVeniceError("/image/multi-edit", res.status, await res.text(), ctx.preset.modelId),
          502
        );
      }
      await callbacks.onDownloading?.();
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (ct.includes("application/json")) {
        const json = (await res.json()) as { images?: string[] };
        const b64 = json.images?.[0];
        if (!b64) {
          throw new StudioError("PROVIDER_ERROR", "Venice multi-edit 未回傳圖片資料", 502);
        }
        await fs.writeFile(outPath, Buffer.from(b64, "base64"));
      } else {
        await fs.writeFile(outPath, Buffer.from(await res.arrayBuffer()));
      }
      return { outputPath: outPath, mediaType: "image" };
    }

    // 3. 標準文生圖 (/image/generate)
    const genBody: Record<string, unknown> = {
      model: ctx.preset.modelId,
      prompt: ctx.prompt,
      format: ext,
      hide_watermark: true,
      safe_mode: false,
      return_binary: false,
    };
    if (params.aspect_ratio && params.aspect_ratio !== "adaptive" && params.aspect_ratio !== "auto") {
      genBody.aspect_ratio = String(params.aspect_ratio);
    }
    if (params.resolution) {
      genBody.resolution = String(params.resolution);
    }

    const res = await fetch(`${this.config.veniceBaseUrl}/image/generate`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.config.veniceApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(genBody),
    });
    if (!res.ok) {
      throw new StudioError(
        "PROVIDER_ERROR",
        formatVeniceError("/image/generate", res.status, await res.text(), ctx.preset.modelId),
        502
      );
    }
    await callbacks.onDownloading?.();
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("image/")) {
      await fs.writeFile(outPath, Buffer.from(await res.arrayBuffer()));
      return { outputPath: outPath, mediaType: "image" };
    }
    const json = (await res.json()) as { id?: string; images?: string[] };
    const b64 = json.images?.[0];
    if (!b64) {
      throw new StudioError("PROVIDER_ERROR", "Venice image/generate 未回傳圖片內容", 502);
    }
    await fs.writeFile(outPath, Buffer.from(b64, "base64"));
    return { outputPath: outPath, mediaType: "image", providerJobId: json.id };
  }

  private async executeLiveVideo(
    ctx: ResolvedExecutionContext,
    params: Record<string, unknown>,
    callbacks: ProviderProgressCallbacks
  ): Promise<ProviderExecutionResult> {
    const body: Record<string, unknown> = {
      model: ctx.preset.modelId,
      prompt: ctx.prompt,
      ...params,
    };

    if (ctx.firstFramePath) {
      body.image_url = await fileToDataUri(ctx.firstFramePath);
    }
    if (ctx.endFramePath) {
      body.end_image_url = await fileToDataUri(ctx.endFramePath);
    }
    if (ctx.refImagePaths.length > 0) {
      body.reference_image_urls = await Promise.all(
        ctx.refImagePaths.map((p) => fileToDataUri(p))
      );
    }
    if (ctx.refAudioPaths.length > 0) {
      body.reference_audio_urls = await Promise.all(
        ctx.refAudioPaths.map((p) => fileToDataUri(p))
      );
    }
    if (ctx.refVideoPaths.length > 0) {
      // 大參考影片超過 16 MB 時先以 FFmpeg 壓縮輕量副本，避免 Base64 超過 32 MiB
      const encodedVideos: string[] = [];
      for (const vp of ctx.refVideoPaths) {
        const stat = await fs.stat(vp);
        if (stat.size > 16 * 1024 * 1024) {
          const compactPath = path.join(ctx.outputDir, `_ref_compact_${randomUUID().slice(0, 6)}.mp4`);
          await runMediaTool(this.config.ffmpegPath, [
            "-y",
            "-i",
            vp,
            "-vf",
            "scale='min(1280,iw)':-2",
            "-c:v",
            "libx264",
            "-crf",
            "26",
            "-preset",
            "veryfast",
            "-c:a",
            "aac",
            "-b:a",
            "96k",
            compactPath,
          ]);
          encodedVideos.push(await fileToDataUri(compactPath));
          await fs.unlink(compactPath).catch(() => {});
        } else {
          encodedVideos.push(await fileToDataUri(vp));
        }
      }
      body.reference_video_urls = encodedVideos;
    }

    const queueRes = await fetch(`${this.config.veniceBaseUrl}/video/queue`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.config.veniceApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!queueRes.ok) {
      throw new StudioError(
        "PROVIDER_ERROR",
        formatVeniceError("/video/queue", queueRes.status, await queueRes.text(), ctx.preset.modelId),
        502
      );
    }

    const queued = (await queueRes.json()) as { queue_id?: string };
    if (!queued.queue_id) {
      throw new StudioError("PROVIDER_ERROR", "Venice video/queue 未回傳 queue_id", 502);
    }

    await callbacks.onQueued?.(queued.queue_id);
    const ext = String(params.output_format || "mp4") === "mov" ? "mov" : "mp4";
    const outPath = path.join(ctx.outputDir, `${ctx.takeId}.${ext}`);
    return this.pollExisting(queued.queue_id, ctx.preset.modelId, outPath, callbacks);
  }

  /**
   * 輪詢 Venice /video/retrieve → 落盤 → ffprobe 驗檔無損 → 才呼叫 /video/complete 清除雲端暫存
   */
  async pollExisting(
    queueId: string,
    modelId: string,
    outputPath: string,
    callbacks: ProviderProgressCallbacks
  ): Promise<ProviderExecutionResult> {
    const maxAttempts = 150; // 最長約 15 分鐘（相容 1080p 長鏡頭）
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await new Promise((r) => setTimeout(r, attempt === 0 ? 3000 : 6000));
      const res = await fetch(`${this.config.veniceBaseUrl}/video/retrieve`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.config.veniceApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          queue_id: queueId,
          model: modelId,
          delete_media_on_completion: false,
        }),
      });

      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (!res.ok) {
        throw new StudioError(
          "PROVIDER_ERROR",
          formatVeniceError("/video/retrieve", res.status, await res.text(), modelId),
          502
        );
      }

      if (contentType.includes("video/") || contentType.includes("application/octet-stream")) {
        await callbacks.onDownloading?.();
        const buf = Buffer.from(await res.arrayBuffer());
        await fs.mkdir(path.dirname(outputPath), { recursive: true });
        await fs.writeFile(outputPath, buf);

        // ffprobe 驗檔無損後才通知 Venice 清理雲端暫存（防掉片鐵律）
        const probed = await this.probeOutputVideo(outputPath);
        await fetch(`${this.config.veniceBaseUrl}/video/complete`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.config.veniceApiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ queue_id: queueId, model: modelId }),
        }).catch(() => {});

        return {
          outputPath,
          mediaType: "video",
          providerJobId: queueId,
          durationSec: probed.durationSec,
          resolution: probed.resolution,
        };
      }

      const statusJson = (await res.json()) as {
        status?: string;
        average_execution_time?: number;
        execution_duration?: number;
        download_url?: string;
        error?: string;
      };

      if (statusJson.download_url) {
        await callbacks.onDownloading?.();
        const dl = await fetch(statusJson.download_url);
        if (!dl.ok) {
          throw new StudioError("PROVIDER_ERROR", `下載 Venice 成品失敗 (${dl.status})`, 502);
        }
        const buf = Buffer.from(await dl.arrayBuffer());
        await fs.mkdir(path.dirname(outputPath), { recursive: true });
        await fs.writeFile(outputPath, buf);
        const probed = await this.probeOutputVideo(outputPath);
        await fetch(`${this.config.veniceBaseUrl}/video/complete`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.config.veniceApiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ queue_id: queueId, model: modelId }),
        }).catch(() => {});
        return {
          outputPath,
          mediaType: "video",
          providerJobId: queueId,
          durationSec: probed.durationSec,
          resolution: probed.resolution,
        };
      }

      if (statusJson.status === "FAILED" || statusJson.error) {
        throw new StudioError(
          "PROVIDER_ERROR",
          formatVeniceError("/video/retrieve", 502, statusJson.error || statusJson.status || "FAILED", modelId),
          502
        );
      }

      const avg = statusJson.average_execution_time || 120_000;
      const elapsed = statusJson.execution_duration || attempt * 6000;
      const pct = Math.min(92, Math.max(8, Math.round((elapsed / avg) * 90)));
      await callbacks.onProgress?.(pct, `Venice 運算中 (${Math.round(elapsed / 1000)}s)`);
    }

    throw new StudioError("PROVIDER_ERROR", `Venice 任務 ${queueId} 輪詢超時`, 504);
  }
}
