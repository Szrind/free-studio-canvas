import { spawn } from "node:child_process";
import os from "node:os";
import type {
  JobContinuityContext,
  JobRecord,
  ProjectMeta,
  StudioEvent,
} from "@studio/shared";
import { killProcessGroup } from "../providers/agentCliTypes.js";
import {
  compactText,
  formatApprovalContinuityLines,
  resolveJobContinuityContext,
} from "./continuityResolver.js";
import { sanitizeClientErrorMessage } from "./errorSanitize.js";
import type { StudioEventBus } from "./eventBus.js";
import type { IdeaStore } from "./ideaStore.js";
import type { ProjectStore } from "./store.js";

const DEBOUNCE_WINDOW_MS = 10_000;
const SEND_TIMEOUT_MS = 10_000;
const MAX_NOTIFY_TEXT_CHARS = 1800;

const STAGE_LABELS: Record<string, string> = {
  prose: "草稿轉正文",
  script: "正文轉劇本",
  storyboard: "劇本轉分鏡",
  prompts: "完整提示詞",
};

const NOTIFIED_EVENT_TYPES = new Set<StudioEvent["type"]>([
  "job.awaiting_approval",
  "job.completed",
  "job.failed",
  "idea.run.completed",
  "idea.run.failed",
]);

export interface TelegramNotifyResult {
  sent: boolean;
  skippedReason?: string;
  message?: string;
}

/**
 * 零 LLM 的行動端深層連結通知模組（Free Studio Canvas）
 * 支援三種發送管道（依序自動選擇）：
 * 1. 標準 Telegram Bot API（TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID）
 * 2. 通用 Webhook（NOTIFY_WEBHOOK_URL，相容 Discord / ntfy / Bark / Slack / n8n）
 * 3. 選配本機 Hermes CLI（僅在明確設定 HERMES_BIN 時啟用）
 * 自動事件嚴格遵守專案 `telegramNotifyEnabled === true`、10 秒防抖與 100% fire-and-forget。
 */
export class TelegramNotifier {
  private readonly lastSentAt = new Map<string, number>();
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly store: ProjectStore,
    private readonly eventBus: StudioEventBus,
    private readonly ideaStore?: IdeaStore
  ) {}

  /**
   * 啟動全域事件訂閱，回傳解除訂閱函式（供 Fastify onClose 清理）
   */
  start(): () => void {
    return this.eventBus.subscribeAll((event) => {
      if (!NOTIFIED_EVENT_TYPES.has(event.type)) return;
      void this.handleEvent(event).catch(() => {
        // 100% fire-and-forget：推播異常絕不干擾主流程
      });
    });
  }

  /**
   * 依事件所屬子系統檢查是否處於 MOCK / 測試模式：
   * - job.*（扣費審核／成片）只看 PROVIDER_MODE
   * - idea.*（文字演變）只看 IDEA_AGENT_MODE
   * 支援「半 Live / 半 Mock」混用時不誤關重要手機通知。
   */
  private isProviderMock(): boolean {
    return process.env.PROVIDER_MODE === "mock" || this.store.config.providerMode === "mock";
  }

  private isIdeaMock(): boolean {
    return process.env.IDEA_AGENT_MODE === "mock" || this.store.config.ideaAgentMode === "mock";
  }

  private isEventMocked(eventType: StudioEvent["type"]): boolean {
    if (eventType.startsWith("job.")) return this.isProviderMock();
    if (eventType.startsWith("idea.")) return this.isIdeaMock();
    return this.isProviderMock() && this.isIdeaMock();
  }

  private resolveBaseUrl(publicBaseUrl?: string): string {
    const fallback =
      this.store.config.publicBaseUrl || `http://127.0.0.1:${this.store.config.port}`;
    const candidate = (publicBaseUrl || "").trim().replace(/\/+$/, "");
    if (!candidate || /[\x00-\x1f\x7f\s]/.test(candidate) || candidate.length > 300) {
      return fallback;
    }
    try {
      const parsed = new URL(candidate);
      if (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        parsed.hostname &&
        !parsed.username &&
        !parsed.password
      ) {
        return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
      }
    } catch {
      // 無效 URL 安全回退預設值
    }
    return fallback;
  }

  private resolveHermesBin(): string {
    return (process.env.HERMES_BIN || this.store.config.hermesBin || "").trim();
  }

  private async dispatchNotification(text: string): Promise<{ ok: boolean; error?: string }> {
    const cfg = this.store.config;
    if (cfg.telegramBotToken && cfg.telegramChatId) {
      return this.dispatchViaTelegramBotApi(cfg.telegramBotToken, cfg.telegramChatId, text);
    }
    if (cfg.notifyWebhookUrl) {
      return this.dispatchViaWebhook(cfg.notifyWebhookUrl, text);
    }
    if (this.resolveHermesBin()) {
      return this.dispatchViaHermes(text);
    }
    return {
      ok: false,
      error: "尚未在 .env 設定 TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID 或 NOTIFY_WEBHOOK_URL。",
    };
  }

  private async dispatchViaTelegramBotApi(
    botToken: string,
    chatId: string,
    text: string
  ): Promise<{ ok: boolean; error?: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    timer.unref();
    try {
      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
        }),
      });
      if (!res.ok) {
        return { ok: false, error: `Telegram Bot API 回應錯誤 (${res.status})` };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Telegram Bot API 連線失敗",
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async dispatchViaWebhook(
    webhookUrl: string,
    text: string
  ): Promise<{ ok: boolean; error?: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    timer.unref();
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          title: "Free Studio Canvas",
          content: text,
          text,
        }),
      });
      if (!res.ok) {
        return { ok: false, error: `Webhook 回應錯誤 (${res.status})` };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Webhook 發送失敗",
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private isWithinDebounce(projectId: string, eventType: StudioEvent["type"]): boolean {
    const now = Date.now();
    const key = `${projectId}:${eventType}`;
    const prev = this.lastSentAt.get(key);
    return prev !== undefined && now - prev < DEBOUNCE_WINDOW_MS;
  }

  private markDebouncedNow(projectId: string, eventType: StudioEvent["type"]): void {
    const now = Date.now();
    const key = `${projectId}:${eventType}`;
    this.lastSentAt.set(key, now);
    // 輕量清理過期鍵避免記憶體緩慢累積
    if (this.lastSentAt.size > 256) {
      for (const [k, ts] of this.lastSentAt.entries()) {
        if (now - ts >= DEBOUNCE_WINDOW_MS * 6) {
          this.lastSentAt.delete(k);
        }
      }
    }
  }

  /**
   * 強制將通知內文控管於安全上限內（相容 Discord 2000 字與 Telegram 4096 字），且一律保留末尾深層連結行
   */
  private clampNotificationLines(bodyLines: string[], footerLine: string): string {
    const full = [...bodyLines, footerLine].join("\n");
    if (full.length <= MAX_NOTIFY_TEXT_CHARS) return full;
    const budget = Math.max(120, MAX_NOTIFY_TEXT_CHARS - footerLine.length - 4);
    const bodyText = bodyLines.join("\n").slice(0, budget).trimEnd();
    return `${bodyText}…\n${footerLine}`;
  }

  private formatCostHint(job: Partial<JobRecord>): string {
    const parts: string[] = [];
    if (typeof job.estimatedCredits === "number" && job.estimatedCredits > 0) {
      parts.push(`${job.estimatedCredits} 積分`);
    } else if (typeof job.creditsCharged === "number" && job.creditsCharged > 0) {
      parts.push(`${job.creditsCharged} 積分`);
    }
    if (typeof job.estimatedUsd === "number" && job.estimatedUsd > 0) {
      parts.push(`$${job.estimatedUsd.toFixed(3)}`);
    }
    return parts.length > 0 ? parts.join(" / ") : "依實際結算";
  }

  buildEventMessage(
    event: StudioEvent,
    projectName: string,
    baseUrl: string,
    continuity?: JobContinuityContext | null
  ): string | null {
    const pidEnc = encodeURIComponent(event.projectId);
    const payload = event.payload ?? {};

    const safeProjectName = compactText(projectName, 60);

    if (event.type === "job.awaiting_approval") {
      const job = (payload.job ?? {}) as Partial<JobRecord>;
      const jobId = typeof job.jobId === "string" ? job.jobId : "";
      const url = `${baseUrl}/?project=${pidEnc}&tab=approvals${
        jobId ? `&approveJob=${encodeURIComponent(jobId)}` : ""
      }`;
      const continuityLines = formatApprovalContinuityLines(
        continuity ?? job.continuityContext ?? null
      );
      return this.clampNotificationLines(
        [
          `🛡️ 待審核付費請求｜${safeProjectName}`,
          `模型：${compactText(job.provider || "-", 24)} / ${compactText(job.modelId || job.presetId || "-", 64)}`,
          `預估費用：${this.formatCostHint(job)}`,
          ...(job.note ? [`備註：${compactText(String(job.note), 80)}`] : []),
          ...continuityLines,
        ],
        `👉 開啟審核：${url}`
      );
    }

    if (event.type === "job.completed") {
      const job = (payload.job ?? {}) as Partial<JobRecord>;
      const ep = typeof job.episodeId === "string" ? job.episodeId : "";
      const url = `${baseUrl}/?project=${pidEnc}${
        ep ? `&episode=${encodeURIComponent(ep)}` : ""
      }&tab=review`;
      return this.clampNotificationLines(
        [
          `🎬 算力成片完成｜${safeProjectName}`,
          `模型：${compactText(job.provider || "-", 24)} / ${compactText(job.modelId || job.presetId || "-", 64)}`,
          `版本：${compactText(job.takeId || "-", 32)}（${this.formatCostHint(job)}）`,
        ],
        `👉 前往 21:9 審片室：${url}`
      );
    }

    if (event.type === "job.failed") {
      const job = (payload.job ?? {}) as Partial<JobRecord>;
      const ep = typeof job.episodeId === "string" ? job.episodeId : "";
      const rawErr = typeof job.error === "string" ? job.error : "未知錯誤";
      const errText = compactText(
        sanitizeClientErrorMessage(rawErr, [this.store.config.dataDir]),
        140
      );
      const url = `${baseUrl}/?project=${pidEnc}${
        ep ? `&episode=${encodeURIComponent(ep)}` : ""
      }&tab=review`;
      return this.clampNotificationLines(
        [
          `⚠️ 生圖／生片失敗｜${safeProjectName}`,
          `模型：${compactText(job.provider || "-", 24)} / ${compactText(job.modelId || job.presetId || "-", 64)}`,
          `原因：${errText}`,
        ],
        `👉 查看詳情：${url}`
      );
    }

    if (event.type === "idea.run.completed") {
      const ideaId = typeof payload.ideaId === "string" ? payload.ideaId : "";
      const stage = typeof payload.stage === "string" ? payload.stage : "";
      const engine = typeof payload.engine === "string" ? payload.engine.toUpperCase() : "AGENT";
      const modelUsed = typeof payload.modelUsed === "string" ? compactText(payload.modelUsed, 64) : "";
      const resultVer =
        typeof payload.resultVersion === "number" ? `v${payload.resultVersion}` : "";
      const hasProposal = Boolean(payload.resultProposalId);
      const stageLabel = STAGE_LABELS[stage] || stage || "想法演變";
      const url = `${baseUrl}/?project=${pidEnc}&tab=ideas${
        ideaId ? `&ideaId=${encodeURIComponent(ideaId)}` : ""
      }`;
      return this.clampNotificationLines(
        [
          `💡 想法演變完成｜${safeProjectName}`,
          `階段：${stageLabel}${hasProposal ? "（點評修訂提案待驗收）" : resultVer ? `（${resultVer}）` : ""}`,
          `引擎：${engine}${modelUsed ? ` · ${modelUsed}` : ""}`,
        ],
        `👉 開啟演變工作台：${url}`
      );
    }

    if (event.type === "idea.run.failed") {
      // 主動取消不重複打擾
      if (payload.status === "CANCELLED") return null;
      const ideaId = typeof payload.ideaId === "string" ? payload.ideaId : "";
      const stage = typeof payload.stage === "string" ? payload.stage : "";
      const engine = typeof payload.engine === "string" ? payload.engine.toUpperCase() : "AGENT";
      const rawErr = typeof payload.error === "string" ? payload.error : "執行失敗";
      const errText = compactText(
        sanitizeClientErrorMessage(rawErr, [this.store.config.dataDir]),
        140
      );
      const stageLabel = STAGE_LABELS[stage] || stage || "想法演變";
      const url = `${baseUrl}/?project=${pidEnc}&tab=ideas${
        ideaId ? `&ideaId=${encodeURIComponent(ideaId)}` : ""
      }`;
      return this.clampNotificationLines(
        [
          `⚠️ 想法演變失敗｜${safeProjectName}`,
          `階段：${stageLabel}（${engine}）`,
          `原因：${errText}`,
        ],
        `👉 前往換引擎重試：${url}`
      );
    }

    return null;
  }

  private async handleEvent(event: StudioEvent): Promise<void> {
    if (this.isEventMocked(event.type)) return;

    const dedupeKey = `${event.projectId}:${event.type}`;
    // 於任何磁碟 I/O 之前先行防抖與併發去重，避免批次送單造成磁碟讀取風暴
    if (this.inFlight.has(dedupeKey) || this.isWithinDebounce(event.projectId, event.type)) {
      return;
    }
    this.inFlight.add(dedupeKey);
    try {
      let meta: ProjectMeta;
      try {
        meta = await this.store.getProjectMeta(event.projectId);
      } catch {
        return;
      }

      if (meta.settings.telegramNotifyEnabled !== true) {
        return;
      }

      const baseUrl = this.resolveBaseUrl(meta.settings.publicBaseUrl);
      let continuity: JobContinuityContext | null = null;
      if (event.type === "job.awaiting_approval") {
        const job = (event.payload?.job ?? {}) as Partial<JobRecord>;
        continuity =
          job.continuityContext ??
          (await resolveJobContinuityContext(
            { store: this.store, ideaStore: this.ideaStore },
            event.projectId,
            job
          ).catch(() => null));
      }
      const message = this.buildEventMessage(event, meta.name, baseUrl, continuity);
      if (!message) return;

      this.markDebouncedNow(event.projectId, event.type);
      const res = await this.dispatchNotification(message);
      if (!res.ok) {
        console.warn(
          `[TelegramNotifier] 推播略過/失敗 (${event.projectId}/${event.type}): ${res.error || "unknown"}`
        );
      }
    } finally {
      this.inFlight.delete(dedupeKey);
    }
  }

  /**
   * 供設定面板呼叫的測試推播端點（MOCK 模式下只組裝回傳不實際送出）
   */
  async sendTestNotification(projectId: string): Promise<TelegramNotifyResult> {
    const meta = await this.store.getProjectMeta(projectId);
    const baseUrl = this.resolveBaseUrl(meta.settings.publicBaseUrl);
    const deepLink = `${baseUrl}/?project=${encodeURIComponent(projectId)}&tab=ideas`;
    const safeName = compactText(meta.name, 60);
    const message = this.clampNotificationLines(
      [
        `🔔 測試通知成功｜${safeName}`,
        `Free Studio Canvas 深層連結推播通道運作正常（零 LLM 直發，不耗生圖／生片額度）。`,
      ],
      `👉 開啟工作台：${deepLink}`
    );

    if (this.isProviderMock() && this.isIdeaMock()) {
      return {
        sent: false,
        skippedReason: "目前為純 MOCK/測試模式，已驗證組裝格式（略過真實發送）",
        message,
      };
    }

    const res = await this.dispatchNotification(message);
    if (!res.ok) {
      return {
        sent: false,
        skippedReason: res.error || "發送通知失敗，請確認 .env 內的 Telegram Bot 或 Webhook 設定",
        message,
      };
    }

    return {
      sent: true,
      message,
    };
  }

  /**
   * 選配本機 CLI 推播備援（僅在設定 HERMES_BIN 且未設定標準 Telegram Bot API / Webhook 時啟用；無 shell 子行程 ＋ 10 秒進程組逾時）
   */
  private dispatchViaHermes(text: string): Promise<{ ok: boolean; error?: string }> {
    const bin = this.resolveHermesBin();

    return new Promise((resolve) => {
      let settled = false;
      const done = (result: { ok: boolean; error?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };

      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(
          bin,
          [
            "send",
            "--to",
            "telegram",
            "--subject",
            "[Studio Canvas]",
            "--file",
            "-",
            "--quiet",
          ],
          {
            shell: false,
            stdio: ["pipe", "pipe", "pipe"],
            detached: process.platform !== "win32",
            env: {
              ...process.env,
              HOME: process.env.HOME || os.homedir(),
              NO_COLOR: "1",
              TERM: "dumb",
            },
          }
        );
      } catch (err) {
        done({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }

      let stderrBuf = "";
      child.stderr?.on("data", (chunk: Buffer | string) => {
        if (stderrBuf.length < 1000) {
          stderrBuf += chunk.toString();
        }
      });

      const timer = setTimeout(() => {
        killProcessGroup(child);
        done({ ok: false, error: "Telegram 推播超過 10 秒逾時已中止" });
      }, SEND_TIMEOUT_MS);
      timer.unref();

      child.once("error", (err) => {
        done({ ok: false, error: err.message });
      });

      child.once("close", (code) => {
        if (code === 0) {
          done({ ok: true });
        } else {
          const cleanErr = stderrBuf
            .replace(/(Bearer\s+|token=|key=|bot\d+:)[^\s"']+/gi, "$1[REDACTED]")
            .trim()
            .slice(0, 240);
          done({
            ok: false,
            error: cleanErr || `本機 CLI 推播異常退出 (code ${code ?? "null"})`,
          });
        }
      });

      child.stdin?.on("error", () => {
        // 避免子行程提早結束時觸發未捕獲 EPIPE
      });
      try {
        child.stdin?.end(text, "utf8");
      } catch {
        // 由 close / error 處理
      }
    });
  }
}
