import dns from "node:dns/promises";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  AnalyzeVideoRequest,
  BuildCanvasFromAnalysisRequest,
  CanvasEdge,
  CanvasNode,
  ShotAnalysis,
  StudioError,
  VideoAnalysis,
  VideoAnalysisSchema,
  VideoMeta,
} from "@studio/shared";
import { runMediaTool } from "./execTool.js";
import { ProjectStore, toPosixPath, writeJsonAtomic } from "./store.js";

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT / Tailscale)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmark)
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function expandIpv6ToHextets(raw: string): number[] | null {
  let addr = raw.trim().toLowerCase().replace(/^\[|\]$/g, "");
  // Convert trailing embedded IPv4 (e.g., ::ffff:127.0.0.1 or 64:ff9b::169.254.169.254) into two hex hextets
  const lastColon = addr.lastIndexOf(":");
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes(".")) {
    const v4 = addr.slice(lastColon + 1).split(".").map((n) => Number.parseInt(n, 10));
    if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;
  const full = [...left, ...Array(Math.max(0, missing)).fill("0"), ...right];
  if (full.length !== 8) return null;
  const nums = full.map((h) => Number.parseInt(h, 16));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return nums;
}

function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const ipVer = net.isIP(ip);
  if (ipVer === 4) {
    return isBlockedIpv4(ip);
  }
  if (ipVer === 6) {
    const h = expandIpv6ToHextets(ip);
    if (!h) return true;
    const isAllZero = h.every((x) => x === 0);
    const isLoopback = h.slice(0, 7).every((x) => x === 0) && h[7] === 1;
    if (isAllZero || isLoopback) return true; // :: and ::1
    // IPv4-mapped (::ffff:0:0/96) and deprecated IPv4-compatible (::/96)
    const zeroPrefix6 = h.slice(0, 5).every((x) => x === 0);
    if (zeroPrefix6 && (h[5] === 0xffff || h[5] === 0x0000)) {
      const embeddedV4 = `${(h[6] >> 8) & 255}.${h[6] & 255}.${(h[7] >> 8) & 255}.${h[7] & 255}`;
      return isBlockedIpv4(embeddedV4);
    }
    // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
    if (h[0] === 0x0064 && h[1] === 0xff9b) {
      if (h[2] === 0x0001) return true;
      if (h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
        const embeddedV4 = `${(h[6] >> 8) & 255}.${h[6] & 255}.${(h[7] >> 8) & 255}.${h[7] & 255}`;
        return isBlockedIpv4(embeddedV4);
      }
    }
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true; // 100::/64 discard
    if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((h[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
    if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    return false;
  }
  return true;
}

export async function assertSafeExternalHttpUrl(rawUrl: string): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new StudioError("VALIDATION_ERROR", `無效的來源影片網址：${rawUrl}`, 400);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new StudioError(
      "VALIDATION_ERROR",
      `僅允許 http:// 或 https:// 公開影片網址，已攔截協定：${parsed.protocol}`,
      400
    );
  }
  const hostname = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname === "metadata.google.internal"
  ) {
    throw new StudioError(
      "VALIDATION_ERROR",
      `拒絕存取本機或內部網域名稱（SSRF 防護）：${hostname}`,
      400
    );
  }
  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      throw new StudioError(
        "VALIDATION_ERROR",
        `拒絕存取本機、私有或雲端中繼資料 IP（SSRF 防護）：${hostname}`,
        400
      );
    }
    return parsed.toString();
  }
  let resolved: Array<{ address: string }>;
  try {
    resolved = await dns.lookup(hostname, { all: true });
  } catch {
    throw new StudioError(
      "VALIDATION_ERROR",
      `無法解析來源網址主機名稱：${hostname}`,
      400
    );
  }
  if (!resolved.length || resolved.some((entry) => isBlockedIp(entry.address))) {
    throw new StudioError(
      "VALIDATION_ERROR",
      `來源網址解析至受保護的本機或私有網段，已依 SSRF 防護攔截：${hostname}`,
      400
    );
  }
  return parsed.toString();
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function formatAspectRatio(width: number, height: number): string {
  if (!width || !height) return "16:9";
  const ratio = width / height;
  if (Math.abs(ratio - 21 / 9) < 0.08) return "21:9";
  if (Math.abs(ratio - 16 / 9) < 0.06) return "16:9";
  if (Math.abs(ratio - 9 / 16) < 0.06) return "9:16";
  if (Math.abs(ratio - 4 / 3) < 0.05) return "4:3";
  if (Math.abs(ratio - 3 / 4) < 0.05) return "3:4";
  if (Math.abs(ratio - 1) < 0.04) return "1:1";
  const d = gcd(width, height);
  return `${Math.round(width / d)}:${Math.round(height / d)}`;
}

function parseFrameRate(raw?: string): number {
  if (!raw) return 24;
  if (raw.includes("/")) {
    const [num, den] = raw.split("/").map(Number);
    if (num && den) return Number((num / den).toFixed(2));
  }
  const val = Number(raw);
  return Number.isFinite(val) && val > 0 ? Number(val.toFixed(2)) : 24;
}

/**
 * 復刻工作室核心服務：下載／匯入參考影片 → FFmpeg 切鏡拆解 → 1:1 關鍵幀 + 2x2 拼圖 + 音軌分離 → 一鍵轉畫布
 */
export class ReplicationService {
  constructor(private readonly store: ProjectStore) {}

  async probeVideo(filePath: string): Promise<VideoMeta> {
    const { stdout } = await runMediaTool(this.store.config.ffprobePath, [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ]);
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string; size?: string };
      streams?: Array<{
        codec_type?: string;
        width?: number;
        height?: number;
        r_frame_rate?: string;
        avg_frame_rate?: string;
      }>;
    };
    const videoStream = parsed.streams?.find((s) => s.codec_type === "video");
    const audioStream = parsed.streams?.find((s) => s.codec_type === "audio");
    const durationSec = Number(
      Number.parseFloat(parsed.format?.duration || "0").toFixed(2)
    );
    const width = videoStream?.width ?? 0;
    const height = videoStream?.height ?? 0;
    const fps = parseFrameRate(
      videoStream?.avg_frame_rate && videoStream.avg_frame_rate !== "0/0"
        ? videoStream.avg_frame_rate
        : videoStream?.r_frame_rate
    );
    const stat = await fs.stat(filePath);
    return {
      durationSec,
      width,
      height,
      aspectRatio: formatAspectRatio(width, height),
      fps,
      hasAudio: Boolean(audioStream),
      sizeBytes: stat.size,
    };
  }

  /**
   * 執行完整參考影片拉片拆解（零 GPU，純 FFmpeg 9 / yt-dlp）
   */
  async analyzeVideo(
    projectId: string,
    input: AnalyzeVideoRequest & {
      uploadedBuffer?: Buffer;
      uploadedFileName?: string;
    }
  ): Promise<VideoAnalysis> {
    await this.store.getProjectMeta(projectId);
    let safeSourceUrl: string | undefined;
    if (!input.uploadedBuffer && !input.localVideoPath && input.sourceUrl) {
      safeSourceUrl = await assertSafeExternalHttpUrl(input.sourceUrl);
    }
    const paths = this.store.getProjectPaths(projectId);
    const analysisId = `anl_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
    const analysisDir = path.join(paths.analysisRoot, analysisId);
    const framesDir = path.join(analysisDir, "frames");
    const gridsDir = path.join(analysisDir, "grids");
    await Promise.all([
      fs.mkdir(framesDir, { recursive: true }),
      fs.mkdir(gridsDir, { recursive: true }),
    ]);

    const sourceVideoPath = path.join(analysisDir, "source.mp4");
    let sourceType: "upload" | "local_path" | "url" = "upload";
    let sourceFileName = input.uploadedFileName || "source.mp4";
    let sourceUrl: string | undefined;

    if (input.uploadedBuffer) {
      const sizeMb = input.uploadedBuffer.byteLength / (1024 * 1024);
      if (sizeMb > this.store.config.maxVideoSizeMb) {
        throw new StudioError(
          "PAYLOAD_TOO_LARGE",
          `上傳影片大小 ${sizeMb.toFixed(1)} MB 超過上限 ${this.store.config.maxVideoSizeMb} MB`,
          413
        );
      }
      sourceType = "upload";
      await fs.writeFile(sourceVideoPath, input.uploadedBuffer);
    } else if (input.localVideoPath) {
      const safePath = this.store.assertAllowedImportPath(input.localVideoPath);
      const stat = await fs.stat(safePath).catch(() => {
        throw new StudioError("NOT_FOUND", `找不到本機影片：${safePath}`, 404);
      });
      if (stat.size / (1024 * 1024) > this.store.config.maxVideoSizeMb) {
        throw new StudioError(
          "PAYLOAD_TOO_LARGE",
          `本機影片超過大小上限 ${this.store.config.maxVideoSizeMb} MB`,
          413
        );
      }
      sourceType = "local_path";
      sourceFileName = path.basename(safePath);
      await fs.copyFile(safePath, sourceVideoPath);
    } else if (input.sourceUrl) {
      sourceType = "url";
      sourceUrl = safeSourceUrl || (await assertSafeExternalHttpUrl(input.sourceUrl));
      await this.downloadWithYtdlp(sourceUrl, sourceVideoPath);
      sourceFileName = "downloaded_source.mp4";
    } else {
      throw new StudioError(
        "VALIDATION_ERROR",
        "請提供上傳影片、本機路徑 (localVideoPath) 或影片連結 (sourceUrl)",
        400
      );
    }

    // 1. ffprobe 量測基本資訊並驗證時長上限
    const meta = await this.probeVideo(sourceVideoPath);
    if (meta.durationSec <= 0) {
      throw new StudioError("MEDIA_TOOL_ERROR", "無法解析影片有效時長，請確認檔案未損毀", 400);
    }
    if (meta.durationSec > this.store.config.maxVideoDurationSec) {
      throw new StudioError(
        "PAYLOAD_TOO_LARGE",
        `影片時長 ${meta.durationSec}s 超過安全上限 ${this.store.config.maxVideoDurationSec}s`,
        413
      );
    }

    // 2. 若有音軌則分離標準 WAV 供外部 Agent 驗音
    let audioTrackPath: string | undefined;
    let audioTrackUrl: string | undefined;
    if (meta.hasAudio) {
      audioTrackPath = path.join(analysisDir, "audio.wav");
      await runMediaTool(this.store.config.ffmpegPath, [
        "-y",
        "-i",
        sourceVideoPath,
        "-vn",
        "-acodec",
        "pcm_s16le",
        "-ar",
        "48000",
        "-ac",
        "2",
        audioTrackPath,
      ]);
      const relAudio = toPosixPath(path.relative(paths.root, audioTrackPath));
      audioTrackUrl = this.store.buildMediaUrl(projectId, relAudio);
    }

    // 3. FFmpeg 自動切鏡點偵測（支援低光閾值、最小鏡長濾噪與固定間隔 fallback）
    const { boundaries, usedFallbackInterval } = await this.detectShotBoundaries(
      sourceVideoPath,
      meta.durationSec,
      input.sceneThreshold,
      input.minShotDurationSec,
      input.maxShots,
      input.fallbackIntervalSec
    );

    // 4. 逐鏡抽取 1:1 原圖關鍵幀（首／中／尾幀）
    const shots: ShotAnalysis[] = [];
    const midFramesForGrids: Array<{ shotIndex: number; filePath: string }> = [];

    for (let i = 0; i < boundaries.length - 1; i++) {
      const shotIndex = i + 1;
      const startSec = Number(boundaries[i].toFixed(2));
      const endSec = Number(boundaries[i + 1].toFixed(2));
      const durationSec = Number(Math.max(0.1, endSec - startSec).toFixed(2));
      const pad = String(shotIndex).padStart(3, "0");

      const tStart = Math.min(endSec, startSec + Math.min(0.08, durationSec * 0.1));
      const tMid = startSec + durationSec * 0.5;
      const tEnd = Math.max(startSec, endSec - Math.min(0.12, durationSec * 0.1));

      const startFrame = path.join(framesDir, `shot_${pad}_start.png`);
      const midFrame = path.join(framesDir, `shot_${pad}_mid.png`);
      const endFrame = path.join(framesDir, `shot_${pad}_end.png`);

      await this.extractFrame(sourceVideoPath, tStart, startFrame);
      await this.extractFrame(sourceVideoPath, tMid, midFrame);
      await this.extractFrame(sourceVideoPath, tEnd, endFrame);

      midFramesForGrids.push({ shotIndex, filePath: midFrame });

      const startRel = toPosixPath(path.relative(paths.root, startFrame));
      const midRel = toPosixPath(path.relative(paths.root, midFrame));
      const endRel = toPosixPath(path.relative(paths.root, endFrame));

      const pacing =
        durationSec < 2.2 ? "快切衝擊" : durationSec < 5.5 ? "中速敘事" : "長鏡頭鋪陳";

      shots.push({
        shotIndex,
        startSec,
        endSec,
        durationSec,
        keyframeStartPath: startFrame,
        keyframeMidPath: midFrame,
        keyframeEndPath: endFrame,
        keyframeStartUrl: this.store.buildMediaUrl(projectId, startRel),
        keyframeMidUrl: this.store.buildMediaUrl(projectId, midRel),
        keyframeEndUrl: this.store.buildMediaUrl(projectId, endRel),
        structureTags: {
          shotSize: "待標註",
          cameraMove: "待標註",
          pacing,
          causalRole:
            shotIndex === 1
              ? "建立／起勢（只拆結構節奏，保留原事件順序）"
              : shotIndex === boundaries.length - 1
              ? "收束／定格（只拆結構節奏，保留原事件順序）"
              : "承接／推進（待外部 Agent 標註戲劇因果）",
          notes: "",
        },
      });
    }

    // 5. 打包 2x2 拼圖（降低視覺 Token 消耗約 75%，純 FFmpeg 零 Native Addon）
    const contactSheets: VideoAnalysis["contactSheets"] = [];
    for (let g = 0; g < midFramesForGrids.length; g += 4) {
      const chunk = midFramesForGrids.slice(g, g + 4);
      const gridIndex = Math.floor(g / 4) + 1;
      const gridPath = path.join(
        gridsDir,
        `grid_${String(gridIndex).padStart(3, "0")}.jpg`
      );
      await this.build2x2Grid(
        chunk.map((c) => c.filePath),
        gridPath
      );
      const relGrid = toPosixPath(path.relative(paths.root, gridPath));
      contactSheets.push({
        index: gridIndex,
        filePath: gridPath,
        httpUrl: this.store.buildMediaUrl(projectId, relGrid),
        shotIndices: chunk.map((c) => c.shotIndex),
      });
    }

    const analysisJsonPath = path.join(analysisDir, "analysis.json");
    const relSource = toPosixPath(path.relative(paths.root, sourceVideoPath));

    const analysis = VideoAnalysisSchema.parse({
      analysisId,
      projectId,
      createdAt: new Date().toISOString(),
      sourceType,
      sourceUrl,
      sourceFileName,
      sourceVideoPath,
      sourceVideoUrl: this.store.buildMediaUrl(projectId, relSource),
      audioTrackPath,
      audioTrackUrl,
      analysisJsonPath,
      detectionParams: {
        sceneThreshold: input.sceneThreshold,
        minShotDurationSec: input.minShotDurationSec,
        usedFallbackInterval,
      },
      meta,
      contactSheets,
      shots,
    });

    await this.store.saveAnalysis(projectId, analysis);

    // 同時於 03_劇本與分鏡交接單/ 寫出一份精簡結構化交接單（原生對齊四層結構）
    await writeJsonAtomic(
      path.join(paths.scriptsDir, `replication_${analysisId}_shots.json`),
      {
        analysisId,
        sourceFileName,
        meta,
        contactSheets: contactSheets.map((c) => c.filePath),
        audioTrackPath: audioTrackPath ?? null,
        shots: shots.map((s) => ({
          shotIndex: s.shotIndex,
          timeRange: `${s.startSec.toFixed(2)}s - ${s.endSec.toFixed(2)}s`,
          durationSec: s.durationSec,
          keyframeMidPath: s.keyframeMidPath,
          structureTags: s.structureTags,
        })),
      }
    );

    return analysis;
  }

  /**
   * 預先手動追蹤 HTTP 3xx 重導向（最多 5 跳），每一跳均強制通過 SSRF 白名單檢查，避免 yt-dlp 自動跟隨惡意重導向至內網或雲端中繼資料服務
   */
  private async resolveSafeRedirectChain(initialUrl: string, maxHops = 5): Promise<string> {
    let current = await assertSafeExternalHttpUrl(initialUrl);
    for (let hop = 0; hop < maxHops; hop++) {
      let res: Response;
      try {
        res = await fetch(current, {
          method: "HEAD",
          redirect: "manual",
          signal: AbortSignal.timeout(8_000),
        });
        if (res.status === 405 || res.status === 501) {
          await res.body?.cancel().catch(() => {});
          res = await fetch(current, {
            method: "GET",
            redirect: "manual",
            signal: AbortSignal.timeout(8_000),
          });
        }
      } catch {
        // 某些影片平台會擋 Node fetch/HEAD 但允許 yt-dlp；保留已驗證的 current 交由 yt-dlp 處理（後續 --dump-json 會再次驗證媒體 URL）
        return current;
      }
      await res.body?.cancel().catch(() => {});
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) return current;
        let nextUrl: string;
        try {
          nextUrl = new URL(loc, current).toString();
        } catch {
          throw new StudioError("VALIDATION_ERROR", `來源網址回傳無效重導向位址：${loc}`, 400);
        }
        current = await assertSafeExternalHttpUrl(nextUrl);
        continue;
      }
      return current;
    }
    throw new StudioError("VALIDATION_ERROR", "來源影片網址重導向層數過多（超過 5 跳）", 400);
  }

  private async downloadWithYtdlp(url: string, outputPath: string): Promise<void> {
    const safeUrl = await this.resolveSafeRedirectChain(url);
    const formatSelector =
      "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/best";
    // 先取影片資訊做時長防護與內嵌串流 URL 二次 SSRF 檢查（使用與下載相同的 -f 篩選條件確保預檢一致）
    const infoRes = await runMediaTool(
      this.store.config.ytdlpPath,
      ["--dump-json", "--no-playlist", "--no-warnings", "-f", formatSelector, "--", safeUrl],
      { timeoutMs: 60_000 }
    );
    const firstJsonLine = infoRes.stdout.trim().split(/\r?\n/)[0];
    if (firstJsonLine) {
      try {
        const meta = JSON.parse(firstJsonLine) as {
          duration?: number;
          url?: string;
          webpage_url?: string;
          manifest_url?: string;
          requested_formats?: Array<{ url?: string; manifest_url?: string }>;
        };
        if (
          typeof meta.duration === "number" &&
          meta.duration > this.store.config.maxVideoDurationSec
        ) {
          throw new StudioError(
            "PAYLOAD_TOO_LARGE",
            `來源影片時長 ${meta.duration}s 超過安全上限 ${this.store.config.maxVideoDurationSec}s`,
            413
          );
        }
        const extractedUrls = new Set<string>();
        for (const candidate of [meta.url, meta.webpage_url, meta.manifest_url]) {
          if (typeof candidate === "string" && candidate.trim()) {
            extractedUrls.add(candidate.trim());
          }
        }
        if (Array.isArray(meta.requested_formats)) {
          for (const fmt of meta.requested_formats) {
            if (typeof fmt?.url === "string" && fmt.url.trim()) {
              extractedUrls.add(fmt.url.trim());
            }
            if (typeof fmt?.manifest_url === "string" && fmt.manifest_url.trim()) {
              extractedUrls.add(fmt.manifest_url.trim());
            }
          }
        }
        for (const candidateUrl of extractedUrls) {
          await assertSafeExternalHttpUrl(candidateUrl);
        }
      } catch (err) {
        if (err instanceof StudioError) throw err;
      }
    }

    const ffmpegDir = path.dirname(this.store.config.ffmpegPath);
    const hasExplicitFfmpegDir = Boolean(
      ffmpegDir && ffmpegDir !== "." && ffmpegDir !== path.sep
    );
    const ytdlpArgs = [
      "--no-playlist",
      "--no-warnings",
      "--max-filesize",
      `${this.store.config.maxVideoSizeMb}M`,
      ...(hasExplicitFfmpegDir ? ["--ffmpeg-location", ffmpegDir] : []),
      "-f",
      formatSelector,
      "--merge-output-format",
      "mp4",
      "-o",
      outputPath,
      "--",
      safeUrl,
    ];

    await runMediaTool(this.store.config.ytdlpPath, ytdlpArgs, {
      timeoutMs: 300_000,
    });
  }

  private async detectShotBoundaries(
    videoPath: string,
    durationSec: number,
    threshold: number,
    minShotDurationSec: number,
    maxShots: number,
    fallbackIntervalSec: number
  ): Promise<{ boundaries: number[]; usedFallbackInterval: boolean }> {
    const { stderr } = await runMediaTool(
      this.store.config.ffmpegPath,
      [
        "-i",
        videoPath,
        "-filter:v",
        `select='gt(scene,${threshold})',showinfo`,
        "-f",
        "null",
        "-",
      ],
      { timeoutMs: 180_000 }
    );

    const rawCuts: number[] = [];
    const regex = /pts_time:([\d.]+)/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(stderr)) !== null) {
      const t = Number.parseFloat(match[1]);
      if (Number.isFinite(t) && t > 0 && t < durationSec) {
        rawCuts.push(t);
      }
    }

    // 過濾太短的誤切鏡頭
    const boundaries: number[] = [0];
    for (const cut of rawCuts) {
      const last = boundaries[boundaries.length - 1];
      if (cut - last >= minShotDurationSec && durationSec - cut >= minShotDurationSec * 0.5) {
        boundaries.push(cut);
      }
      if (boundaries.length >= maxShots) break;
    }

    let usedFallbackInterval = false;
    // 若未偵測到任何切點（例如暗黑低光片或一鏡到底）且影片夠長，改採等距補點以利結構拆解
    if (boundaries.length === 1 && durationSec > fallbackIntervalSec * 1.6) {
      usedFallbackInterval = true;
      for (
        let t = fallbackIntervalSec;
        t < durationSec - 0.5 && boundaries.length < maxShots;
        t += fallbackIntervalSec
      ) {
        boundaries.push(Number(t.toFixed(2)));
      }
    }

    boundaries.push(durationSec);
    return { boundaries, usedFallbackInterval };
  }

  private async extractFrame(
    videoPath: string,
    timestampSec: number,
    outputPath: string
  ): Promise<void> {
    await runMediaTool(this.store.config.ffmpegPath, [
      "-y",
      "-ss",
      String(Math.max(0, timestampSec).toFixed(3)),
      "-i",
      videoPath,
      "-frames:v",
      "1",
      "-q:v",
      "2",
      outputPath,
    ]);
  }

  /**
   * 使用 FFmpeg 9 將 1–4 張關鍵幀無依賴拼成 2x2 拼圖（每格 640x360 等比補黑）
   */
  private async build2x2Grid(framePaths: string[], outputPath: string): Promise<void> {
    if (framePaths.length === 1) {
      await runMediaTool(this.store.config.ffmpegPath, [
        "-y",
        "-i",
        framePaths[0],
        "-vf",
        "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black",
        "-q:v",
        "3",
        outputPath,
      ]);
      return;
    }

    // 補齊至 4 張（若不足 4 張，最後補黑色畫面）
    const args: string[] = ["-y"];
    for (const fp of framePaths) {
      args.push("-i", fp);
    }
    const missing = 4 - framePaths.length;
    for (let i = 0; i < missing; i++) {
      args.push("-f", "lavfi", "-i", "color=c=black:s=640x360:d=1");
    }

    const filterParts = [
      "[0:v]scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2:black[v0]",
      "[1:v]scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2:black[v1]",
      "[2:v]scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2:black[v2]",
      "[3:v]scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2:black[v3]",
      "[v0][v1][v2][v3]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[out]",
    ].join(";");

    args.push(
      "-filter_complex",
      filterParts,
      "-map",
      "[out]",
      "-frames:v",
      "1",
      "-q:v",
      "3",
      outputPath
    );

    await runMediaTool(this.store.config.ffmpegPath, args);
  }

  /**
   * 一鍵將復刻拆解結果轉換為無限畫布上的標準可編輯節點鏈（嚴格遵守樂觀鎖）
   */
  async buildCanvasFromAnalysis(
    projectId: string,
    analysisId: string,
    req: BuildCanvasFromAnalysisRequest
  ): Promise<{
    revision: number;
    createdNodeIds: string[];
    createdEdgeIds: string[];
  }> {
    const analysis = await this.store.getAnalysis(projectId, analysisId);
    const ep = this.store.normalizeEpisodeId(req.episodeId);
    const canvas = await this.store.getCanvas(projectId, ep);
    const presets = await this.store.loadPresets();
    const vidPreset = presets.presets.find((p) => p.id === req.defaultVideoPresetId);
    const imgPreset = presets.presets.find((p) => p.id === req.defaultImagePresetId);

    const selectedShots =
      req.shotIndices && req.shotIndices.length > 0
        ? analysis.shots.filter((s) => req.shotIndices!.includes(s.shotIndex))
        : analysis.shots;

    if (selectedShots.length === 0) {
      throw new StudioError("VALIDATION_ERROR", "沒有符合條件的鏡頭可建立畫布節點", 400);
    }

    // 計算新節點起始 Y 座標，避免重疊既有畫布內容
    const maxExistingY = canvas.nodes.reduce(
      (acc, n) => Math.max(acc, n.position.y),
      -260
    );
    const baseY = maxExistingY + 320;
    const rowSpacing = 310;

    const nodes: CanvasNode[] = [];
    const edges: CanvasEdge[] = [];

    selectedShots.forEach((shot, idx) => {
      const y = baseY + idx * rowSpacing;
      const suffix = `${analysisId.slice(-5)}_s${String(shot.shotIndex).padStart(2, "0")}`;

      const assetId = `node_ref_${suffix}`;
      const promptId = `node_prompt_${suffix}`;
      const imgId = `node_img_${suffix}`;
      const vidId = `node_vid_${suffix}`;
      const resId = `node_res_${suffix}`;

      // 1. 參考原片關鍵幀節點
      nodes.push({
        id: assetId,
        type: "asset",
        position: { x: 60, y },
        data: {
          label: `Shot ${shot.shotIndex} 原片關鍵幀 (${shot.startSec}s–${shot.endSec}s)`,
          assetRole: "reference_video",
          mediaType: "image",
          filePath: shot.keyframeMidPath || shot.keyframeStartPath,
          httpUrl: shot.keyframeMidUrl || shot.keyframeStartUrl,
        },
      });

      // 2. 提示詞節點（只放結構與節奏模板，絕不自動篡改劇情與台詞順序）
      const defaultPromptText = [
        `【Shot ${shot.shotIndex}｜原片時間 ${shot.startSec}s - ${shot.endSec}s（約 ${shot.durationSec}s）】`,
        `景別／運鏡：${shot.structureTags.shotSize} / ${shot.structureTags.cameraMove}`,
        `節奏定位：${shot.structureTags.pacing}`,
        `因果角色：${shot.structureTags.causalRole}`,
        `---`,
        `（請貼入由外部導演流程編譯之正式提示詞，系統將原樣保留不自動改寫）`,
      ].join("\n");

      nodes.push({
        id: promptId,
        type: "prompt",
        position: { x: 380, y },
        data: {
          label: `Shot ${shot.shotIndex} 提示詞`,
          content: defaultPromptText,
          sourceTag: "復刻結構初始化",
          shotIndex: shot.shotIndex,
          durationHintSec: shot.durationSec,
          history: [],
        },
      });

      let upstreamVisualNodeId = assetId;

      // 3. 生圖節點（選配）
      if (req.includeImageNodes) {
        nodes.push({
          id: imgId,
          type: "image_gen",
          position: { x: 740, y },
          data: {
            label: `Shot ${shot.shotIndex} 關鍵幀生成`,
            provider: (imgPreset?.provider as "venice" | "renoise" | "mock") || "venice",
            presetId: imgPreset?.id || req.defaultImagePresetId,
            mode: "text_to_image",
            params: {
              ...(imgPreset?.defaults ?? {}),
              aspect_ratio: analysis.meta.aspectRatio,
            },
          },
        });
        edges.push({
          id: `edge_${promptId}_to_${imgId}`,
          source: promptId,
          target: imgId,
          targetHandle: "prompt",
        });
        edges.push({
          id: `edge_${assetId}_to_${imgId}`,
          source: assetId,
          target: imgId,
          targetHandle: "ref_images",
          data: { order: 1 },
        });
        upstreamVisualNodeId = imgId;
      }

      // 4. 影片生成節點（預設 480p 初稿；自動對齊所選模型支援的合法秒數與 I2V/R2V 插槽）
      if (req.includeVideoNodes) {
        const rawSec = Math.max(3, Math.min(15, Math.round(shot.durationSec)));
        const supportedNums = (vidPreset?.supportedDurations ?? [])
          .map((d) => Number.parseInt(d, 10))
          .filter((n) => Number.isFinite(n) && n > 0);
        const pickedSec =
          supportedNums.length > 0
            ? supportedNums.reduce((best, cur) =>
                Math.abs(cur - rawSec) < Math.abs(best - rawSec) ? cur : best
              )
            : rawSec;
        const isI2V = vidPreset?.mode === "image_to_video";
        const omitAspect = Boolean(
          (vidPreset?.rules as Record<string, unknown> | undefined)?.omitAspectRatio
        );
        const vidParams: Record<string, unknown> = {
          ...(vidPreset?.defaults ?? {}),
          duration: `${pickedSec}s`,
          resolution: "480p",
          ...(omitAspect
            ? {}
            : { aspect_ratio: isI2V ? "adaptive" : analysis.meta.aspectRatio }),
        };
        nodes.push({
          id: vidId,
          type: "video_gen",
          position: { x: req.includeImageNodes ? 1100 : 740, y },
          data: {
            label: `Shot ${shot.shotIndex} 影片生成 (${pickedSec}s)`,
            provider: (vidPreset?.provider as "venice" | "renoise" | "mock") || "venice",
            presetId: vidPreset?.id || req.defaultVideoPresetId,
            params: vidParams,
          },
        });
        edges.push({
          id: `edge_${promptId}_to_${vidId}`,
          source: promptId,
          target: vidId,
          targetHandle: "prompt",
        });
        edges.push({
          id: `edge_${upstreamVisualNodeId}_to_${vidId}`,
          source: upstreamVisualNodeId,
          target: vidId,
          targetHandle: isI2V ? "first_frame" : "ref_images",
          ...(isI2V ? {} : { data: { order: 1 } }),
        });
      }

      // 5. 結果與版本櫃節點
      const producerId = req.includeVideoNodes
        ? vidId
        : req.includeImageNodes
        ? imgId
        : null;
      if (producerId) {
        nodes.push({
          id: resId,
          type: "result",
          position: { x: req.includeImageNodes && req.includeVideoNodes ? 1460 : 1100, y },
          data: {
            label: `Shot ${shot.shotIndex} 成品版本櫃`,
            selectedTakeId: null,
            takes: [],
          },
        });
        edges.push({
          id: `edge_${producerId}_to_${resId}`,
          source: producerId,
          target: resId,
          targetHandle: "takes_in",
        });
      }
    });

    const patchRes = await this.store.patchCanvas(
      projectId,
      {
        expectedRevision: req.expectedRevision,
        episodeId: ep,
        updatedBy: req.updatedBy || "replication-builder",
        upsertNodes: nodes,
        upsertEdges: edges,
      },
      ep
    );

    return {
      revision: patchRes.canvas.revision,
      createdNodeIds: nodes.map((n) => n.id),
      createdEdgeIds: edges.map((e) => e.id),
    };
  }
}
