import React from "react";
import {
  X,
  Link2,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  RefreshCw,
  LogOut,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import { useStudioStore } from "../store";
import { CircularBalanceGauge, CircularBalanceIcon } from "./CircularBalanceGauge";

const RENOISE_ENDPOINTS = [
  {
    url: "https://renoise.tv/api/public/mcp",
    title: "Renoise 主站（renoise.tv）",
    desc: "推薦！對齊官方 renoise.tv 雲端素材庫（@material:<ID>）與 OAuth 2.1 連線。",
  },
  {
    url: "https://renoise.ai/api/public/mcp",
    title: "Renoise 國際站（renoise.ai）",
    desc: "若您的帳號建立於國際版網域，可切換至此端點授權。",
  },
] as const;

function formatUsd(val: number | null | undefined, digits = 2): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "--";
  return `$${val.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function formatNum(val: number | null | undefined, digits = 2): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "--";
  return val.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
}

function calcLogGaugePct(value: number | null | undefined, maxPower: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(96, Math.max(12, Math.round((Math.log10(value + 1) / maxPower) * 100)));
}

/**
 * 統一雙平台連線與圓形環狀餘額遙測視窗（Venice AI × Renoise AI — 黑金機密終端版）
 * - 頂部左右並排以 CircularBalanceGauge 圓形儀表即時顯示雙平台餘額
 * - 下方點選卡片或分頁可檢視 Venice 詳情或進行 Renoise OAuth 授權管理
 */
export function PlatformsBalanceModal() {
  const {
    platformsModalOpen,
    platformsModalTab,
    setPlatformsModalOpen,
    setPlatformsModalTab,
    health,
    veniceStatus,
    renoiseStatus,
    refreshVeniceStatus,
    refreshRenoiseStatus,
    bootstrap,
    pushToast,
  } = useStudioStore();

  const [selectedUrl, setSelectedUrl] = React.useState<string>(
    "https://renoise.tv/api/public/mcp"
  );
  const [busy, setBusy] = React.useState(false);
  const { t } = useI18n();
  const [authBusy, setAuthBusy] = React.useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = React.useState(false);

  // 每次開啟視窗皆自動並發向兩平台拉取最新實時餘額（零扣費）
  React.useEffect(() => {
    if (!platformsModalOpen) {
      setConfirmDisconnect(false);
      return;
    }
    if (renoiseStatus?.mcpUrl) {
      setSelectedUrl(renoiseStatus.mcpUrl);
    }
    let active = true;
    const probeBoth = async () => {
      setBusy(true);
      try {
        await Promise.all([
          refreshVeniceStatus(true),
          renoiseStatus?.connected ? refreshRenoiseStatus(true) : Promise.resolve(),
        ]);
      } finally {
        if (active) setBusy(false);
      }
    };
    void probeBoth();
    return () => {
      active = false;
    };
  }, [
    platformsModalOpen,
    renoiseStatus?.mcpUrl,
    renoiseStatus?.connected,
    refreshVeniceStatus,
    refreshRenoiseStatus,
  ]);

  React.useEffect(() => {
    if (!platformsModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPlatformsModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [platformsModalOpen, setPlatformsModalOpen]);

  if (!platformsModalOpen) return null;

  const veniceConfigured = Boolean(veniceStatus?.configured ?? health?.veniceConfigured);
  const veniceAcc = veniceStatus?.account;
  const veniceMode = veniceStatus?.providerMode ?? health?.providerMode ?? "mock";
  const veniceHealthy = veniceConfigured && !veniceStatus?.probeError;

  const renoiseConnected = Boolean(renoiseStatus?.connected);
  const renoiseAcc = renoiseStatus?.account as
    | {
        balance?: number;
        plan?: string;
        planStatus?: string;
        tasks?: { active?: number; limit?: number };
        profile?: { displayName?: string; maskedEmail?: string };
      }
    | undefined;

  const veniceGaugePct = !veniceConfigured
    ? 0
    : veniceAcc?.balances.USD != null
    ? calcLogGaugePct(veniceAcc.balances.USD, 3.2)
    : 72;

  const renoiseGaugePct = !renoiseConnected
    ? 0
    : typeof renoiseAcc?.balance === "number"
    ? calcLogGaugePct(renoiseAcc.balance, 5.0)
    : 68;

  const handleRefreshBoth = async () => {
    setBusy(true);
    try {
      await Promise.all([
        refreshVeniceStatus(true),
        renoiseConnected ? refreshRenoiseStatus(true) : Promise.resolve(),
      ]);
      pushToast("info", "已刷新 Venice 與 Renoise 雙平台實時餘額");
    } finally {
      setBusy(false);
    }
  };

  const handleStartOAuth = async () => {
    setAuthBusy(true);
    try {
      const origin = window.location.origin;
      const res = await api.startRenoiseOAuth(origin, selectedUrl);
      window.location.href = res.authorizeUrl;
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
      setAuthBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setAuthBusy(true);
    try {
      await api.disconnectRenoise();
      await refreshRenoiseStatus(false);
      await bootstrap();
      setConfirmDisconnect(false);
      pushToast("info", "已中斷 Renoise 帳號連結");
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4 backdrop-blur-sm"
      onClick={() => setPlatformsModalOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="chamfer-card gold-border-glow flex max-h-[90dvh] w-full max-w-xl flex-col border border-gold-border bg-surface shadow-2xl"
      >
        {/* 頂部標題列 */}
        <div className="flex items-center justify-between border-b border-stroke bg-obsidian/70 px-4 sm:px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <CircularBalanceIcon
              veniceActive={veniceConfigured}
              renoiseActive={renoiseConnected}
              className="h-5 w-5 shrink-0"
            />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-ink truncate">
                {t("雙平台連線與實時餘額", "Provider Connections & Balances")}
              </h2>
              <p className="text-[11px] text-zinc-400 truncate">
                {t(
                  "Venice AI × Renoise AI・免費唯讀即時查詢（零扣費）",
                  "Venice AI × Renoise AI · Free read-only balance probe ($0)"
                )}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRefreshBoth()}
              className="chamfer-sm inline-flex items-center gap-1 border border-gold-border/70 bg-panel px-2.5 py-1.5 text-[11px] font-semibold text-gold hover:bg-gold/15 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
              <span>{t("刷新", "Refresh")}</span>
            </button>
            <button
              type="button"
              onClick={() => setPlatformsModalOpen(false)}
              className="chamfer-sm border border-stroke bg-panel p-1.5 text-zinc-400 hover:border-gold-border hover:text-gold transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 主內容區 */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs">
          {/* 雙平台並排圓環儀表總覽卡（點擊卡片可切換下方詳情） */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Venice 圓環總覽卡 */}
            <button
              type="button"
              onClick={() => setPlatformsModalTab("venice")}
              className={`chamfer-card text-left border p-3.5 transition-all ${
                platformsModalTab === "venice"
                  ? "border-gold bg-gold/10 gold-border-glow"
                  : "border-stroke bg-panel hover:border-gold-border"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-ink">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      veniceHealthy ? "bg-gold" : "bg-signal"
                    }`}
                  />
                  Venice AI
                </span>
                <span className="border border-gold-border/60 bg-obsidian px-1.5 py-0.5 font-mono-tech text-[10px] uppercase text-gold">
                  {veniceAcc?.apiTier?.id || veniceMode}
                </span>
              </div>

              <div className="mt-3 flex items-center gap-3">
                <CircularBalanceGauge
                  size={54}
                  pct={veniceGaugePct}
                  centerText={veniceConfigured ? "USD" : "OFF"}
                  tone={veniceHealthy ? "gold" : "signal"}
                />
                <div className="min-w-0 flex-1">
                  <div
                    className="font-mono-tech text-lg font-bold text-gold truncate"
                    title={
                      veniceAcc?.balances.USD != null
                        ? `精確餘額：${formatUsd(veniceAcc.balances.USD, 4)}`
                        : undefined
                    }
                  >
                    {busy && !veniceAcc ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-normal text-zinc-400">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-gold" />
                        查詢中...
                      </span>
                    ) : veniceConfigured ? (
                      formatUsd(veniceAcc?.balances.USD, 2)
                    ) : (
                      "未設定"
                    )}
                  </div>
                  <div className="text-[10px] text-zinc-400">USD 現金餘額</div>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-stroke/70 pt-2 font-mono-tech text-[10px] text-zinc-400">
                <span>DIEM {formatNum(veniceAcc?.balances.DIEM, 2)}</span>
                <span>贈送 {formatNum(veniceAcc?.balances.BUNDLED_CREDITS, 2)}</span>
                <span>{veniceAcc ? `${veniceAcc.modelLimitCount} 模型` : "--"}</span>
              </div>
            </button>

            {/* Renoise 圓環總覽卡 */}
            <button
              type="button"
              onClick={() => setPlatformsModalTab("renoise")}
              className={`chamfer-card text-left border p-3.5 transition-all ${
                platformsModalTab === "renoise"
                  ? "border-gold bg-panel-high gold-border-glow"
                  : "border-stroke bg-panel hover:border-gold-border"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-ink">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      renoiseConnected ? "bg-ink" : "bg-signal"
                    }`}
                  />
                  Renoise AI
                </span>
                <span className="border border-stroke bg-obsidian px-1.5 py-0.5 font-mono-tech text-[10px] text-zinc-200 truncate max-w-[96px]">
                  {renoiseAcc?.plan || (renoiseConnected ? "已連線" : "未連結")}
                </span>
              </div>

              <div className="mt-3 flex items-center gap-3">
                <CircularBalanceGauge
                  size={54}
                  pct={renoiseGaugePct}
                  centerText={renoiseConnected ? "積分" : "OFF"}
                  tone={renoiseConnected && !renoiseStatus?.expired ? "white" : "signal"}
                />
                <div className="min-w-0 flex-1">
                  <div className="font-mono-tech text-lg font-bold text-ink truncate">
                    {busy && renoiseConnected && !renoiseAcc ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-normal text-zinc-400">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-gold" />
                        查詢中...
                      </span>
                    ) : renoiseConnected && typeof renoiseAcc?.balance === "number" ? (
                      renoiseAcc.balance.toLocaleString()
                    ) : renoiseConnected ? (
                      "--"
                    ) : (
                      "未連結"
                    )}
                  </div>
                  <div className="text-[10px] text-zinc-400">可用積分餘額</div>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-stroke/70 pt-2 font-mono-tech text-[10px] text-zinc-400">
                <span>
                  並行 {renoiseAcc?.tasks?.active ?? 0} / {renoiseAcc?.tasks?.limit ?? "-"}
                </span>
                <span className="truncate max-w-[130px] font-sans">
                  {renoiseAcc?.profile?.displayName ||
                    (renoiseConnected ? "OAuth 2.1" : "點擊前往授權")}
                </span>
              </div>
            </button>
          </div>

          {/* 下方分頁詳情 */}
          {platformsModalTab === "venice" ? (
            <div className="space-y-3">
              <div
                className={`chamfer-card border p-3.5 space-y-2 ${
                  veniceHealthy
                    ? "border-gold-border bg-gold/10"
                    : "border-signal bg-signal/10"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold">
                    {veniceHealthy ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-gold" />
                        <span className="text-gold-light">Venice AI API 狀態正常</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="h-4 w-4 text-signal-bright" />
                        <span className="text-ink">
                          {veniceConfigured
                            ? "Venice 探測提醒"
                            : "VPS .env 尚未設定 VENICE_API_KEY"}
                        </span>
                      </>
                    )}
                  </div>
                  <span className="chamfer-sm inline-flex items-center gap-1.5 px-2 py-0.5 font-mono-tech text-[10px] uppercase border border-stroke bg-obsidian text-ink">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        veniceMode === "live" ? "bg-signal" : "bg-zinc-500"
                      }`}
                    />
                    模式：{veniceMode}
                  </span>
                </div>

                <div className="text-[11px] text-zinc-300 font-mono-tech break-all">
                  端點：{veniceStatus?.baseUrl || "https://api.venice.ai/api/v1"}
                </div>

                {(veniceAcc?.keyExpiration ||
                  veniceAcc?.nextEpochBegins ||
                  veniceStatus?.checkedAt) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[10px] text-zinc-400">
                    {veniceAcc?.keyExpiration && (
                      <div>
                        Key 效期：{new Date(veniceAcc.keyExpiration).toLocaleString("zh-TW")}
                      </div>
                    )}
                    {veniceAcc?.nextEpochBegins && (
                      <div>
                        下個週期：{new Date(veniceAcc.nextEpochBegins).toLocaleString("zh-TW")}
                      </div>
                    )}
                    {veniceStatus?.checkedAt && (
                      <div>
                        最後更新：{new Date(veniceStatus.checkedAt).toLocaleTimeString("zh-TW")}
                      </div>
                    )}
                    {veniceAcc && (
                      <div>
                        權限狀態：
                        <strong
                          className={
                            veniceAcc.accessPermitted ? "text-gold" : "text-signal-bright"
                          }
                        >
                          {veniceAcc.accessPermitted ? "允許存取" : "受限"}
                        </strong>
                      </div>
                    )}
                  </div>
                )}

                {veniceStatus?.probeError && (
                  <div className="border border-signal/60 bg-signal/15 p-2 text-[11px] text-ink">
                    探測提醒：{veniceStatus.probeError}
                  </div>
                )}
              </div>

              <div className="chamfer-sm flex items-start gap-2 border border-stroke bg-obsidian/80 p-3 text-[11px] text-zinc-400 leading-relaxed">
                <ShieldCheck className="h-4 w-4 shrink-0 text-gold mt-0.5" />
                <span>
                  <code className="font-mono-tech text-gold">VENICE_API_KEY</code> 僅安全存放於
                  VPS 本機 <code className="font-mono-tech text-zinc-200">.env</code>（0600
                  權限），絕不外流至瀏覽器。餘額查詢與生片前官方{" "}
                  <code className="font-mono-tech text-zinc-200">/video/quote</code>{" "}
                  報價皆為免費唯讀端點。
                </span>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div
                className={`chamfer-card border p-3.5 space-y-2 ${
                  renoiseConnected
                    ? "border-gold-border bg-gold/10"
                    : "border-signal bg-signal/10"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold">
                    {renoiseConnected ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-gold" />
                        <span className="text-gold-light">Renoise 官方 MCP 已連線</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="h-4 w-4 text-signal-bright" />
                        <span className="text-ink">
                          {renoiseStatus?.expired
                            ? "授權憑證已過期，請重新登入"
                            : "尚未連結 Renoise 帳號"}
                        </span>
                      </>
                    )}
                  </div>
                  <span className="border border-stroke bg-obsidian px-2 py-0.5 font-mono-tech text-[10px] text-zinc-300">
                    {renoiseStatus?.authMethod || "none"}
                  </span>
                </div>

                <div className="text-[11px] text-zinc-300 font-mono-tech break-all">
                  端點：{renoiseStatus?.mcpUrl || selectedUrl}
                </div>

                {renoiseStatus?.connectedAt && (
                  <div className="text-[10px] text-zinc-400">
                    連結時間：{new Date(renoiseStatus.connectedAt).toLocaleString("zh-TW")}
                    {renoiseStatus.expiresAt
                      ? ` · 效期至 ${new Date(renoiseStatus.expiresAt).toLocaleString("zh-TW")}`
                      : ""}
                  </div>
                )}

                {renoiseAcc?.profile?.displayName && (
                  <div className="text-[10px] text-zinc-400">
                    登入帳號：{renoiseAcc.profile.displayName}
                    {renoiseAcc.profile.maskedEmail ? ` (${renoiseAcc.profile.maskedEmail})` : ""}
                  </div>
                )}

                {renoiseStatus?.probeError && (
                  <div className="border border-signal/60 bg-signal/15 p-2 text-[11px] text-ink">
                    探測提醒：{renoiseStatus.probeError}
                  </div>
                )}
              </div>

              {/* Renoise 站點選擇 */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-zinc-300">Renoise 官方站點</div>
                <div className="space-y-1.5">
                  {RENOISE_ENDPOINTS.map((opt) => (
                    <label
                      key={opt.url}
                      className={`chamfer-sm flex cursor-pointer items-start gap-2.5 border p-2.5 transition-colors ${
                        selectedUrl === opt.url
                          ? "border-gold-border bg-gold/10"
                          : "border-stroke bg-panel hover:border-zinc-500"
                      }`}
                    >
                      <input
                        type="radio"
                        name="renoiseEndpointUnified"
                        checked={selectedUrl === opt.url}
                        onChange={() => setSelectedUrl(opt.url)}
                        className="mt-0.5 accent-gold"
                      />
                      <div className="space-y-0.5">
                        <div className="font-semibold text-ink">{opt.title}</div>
                        <div className="text-[11px] text-zinc-400">{opt.desc}</div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              {/* Renoise 授權操作按鈕 */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {renoiseConnected ? (
                  <>
                    {confirmDisconnect ? (
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="text-signal-bright font-semibold">確定中斷 Renoise？</span>
                        <button
                          type="button"
                          disabled={authBusy}
                          onClick={() => void handleDisconnect()}
                          className="chamfer-sm bg-signal px-2.5 py-1.5 font-bold text-white hover:bg-signal-bright disabled:opacity-50"
                        >
                          確定
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDisconnect(false)}
                          className="chamfer-sm border border-stroke px-2.5 py-1.5 text-zinc-300"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={authBusy}
                        onClick={() => setConfirmDisconnect(true)}
                        className="chamfer-sm inline-flex items-center gap-1.5 border border-signal/60 bg-signal/15 px-3 py-1.5 text-xs font-medium text-signal-bright hover:bg-signal/25 disabled:opacity-50"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        斷開 Renoise
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={() => void handleStartOAuth()}
                      className="chamfer-sm inline-flex items-center gap-1.5 bg-gold px-3.5 py-1.5 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-50"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      重新授權 Renoise
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void handleStartOAuth()}
                    className="chamfer-sm flex w-full items-center justify-center gap-2 bg-gold py-2.5 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-50"
                  >
                    {authBusy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        正在向 Renoise 註冊授權請求...
                      </>
                    ) : (
                      <>
                        <Link2 className="h-4 w-4" />
                        前往 Renoise 官方登入並授權
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
