import React from "react";
import type { CanvasNode, StoryboardShot } from "@studio/shared";
import {
  AlertTriangle,
  ArrowRight,
  Award,
  Check,
  Clapperboard,
  Copy,
  Film,
  Loader2,
  Lock,
  Maximize2,
  MessageSquarePlus,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Star,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from "lucide-react";
import { api, type IdeaBundleResponse } from "../api";
import { formatDefaultEpisodeName, useI18n } from "../i18n";
import { useIdeaStore } from "../ideaStore";
import { useStudioStore } from "../store";

const CINEMA_CRITIQUE_GATES = [
  { id: "gate_physics", zh: "① 物理／畸變破綻", en: "① Physics / Distortion Glitch" },
  { id: "gate_identity", zh: "② 臉部／資產串臉", en: "② Face / Asset Drift" },
  { id: "gate_camera", zh: "③ 運鏡／節奏失控", en: "③ Camera / Pacing Off" },
  { id: "gate_lighting", zh: "④ 光影／色調偏移", en: "④ Lighting / Color Shift" },
  { id: "gate_audio", zh: "⑤ 口型／音畫錯拍", en: "⑤ Lip-Sync / Audio Drift" },
  { id: "gate_soft", zh: "⑥ 軟審核／過度平滑", en: "⑥ Over-Smoothed / Soft Filter" },
] as const;

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.5] as const;

function formatTimecode(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00.00";
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  const secsInt = Math.floor(rem);
  const hundredths = Math.floor((rem - secsInt) * 100);
  return `${String(mins).padStart(2, "0")}:${String(secsInt).padStart(2, "0")}.${String(
    hundredths
  ).padStart(2, "0")}`;
}

/**
 * 21:9 六關退貨電影審片室（ReviewRoomModal — 黑金機密終端純黑暗房版）
 * - 開啟後才掛載 `<video preload="metadata" playsInline>`，絕不偷吃行動流量
 * - 支援 21:9 電影框切換、±0.25s 微步進、0.5x–1.5x 慢放、時間碼拖拉、全螢幕橫屏
 * - 支援六關電影退貨晶片 ＋ 自動依 originMeta 時間碼反查 SHxx 回灌分鏡點評
 */
export function ReviewRoomModal() {
  const {
    reviewTarget,
    shotComments,
    closeReviewRoom,
    setShotComment,
    loadProjectIdeas,
    setActiveStage,
    setActiveClipFilter,
    setFocusedShotId,
    setModalOpen,
    setActiveMobileTab,
    openLightbox,
  } = useIdeaStore();

  const {
    currentProjectId,
    currentEpisodeId,
    nodes,
    patchCanvasSafe,
    refreshProject,
    pushToast,
  } = useStudioStore();

  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const playerContainerRef = React.useRef<HTMLElement | null>(null);

  const [cinemaCrop, setCinemaCrop] = React.useState(true);
  const [isPlaying, setIsPlaying] = React.useState(false);
  const [isMuted, setIsMuted] = React.useState(false);
  const [playbackRate, setPlaybackRate] = React.useState<number>(1);
  const [currentTime, setCurrentTime] = React.useState<number>(0);
  const [duration, setDuration] = React.useState<number>(0);

  const [selectedGates, setSelectedGates] = React.useState<string[]>([]);
  const [customNote, setCustomNote] = React.useState("");
  const [manualShotId, setManualShotId] = React.useState<string>("");

  const [ideaBundle, setIdeaBundle] = React.useState<IdeaBundleResponse | null>(null);
  const [loadingIdeaMeta, setLoadingIdeaMeta] = React.useState(false);
  const [busyAction, setBusyAction] = React.useState<"star" | "promote" | "jump" | null>(null);
  const { t, isEn } = useI18n();
  const [starredTakeId, setStarredTakeId] = React.useState<string | null>(null);
  const [lastInjectedShotId, setLastInjectedShotId] = React.useState<string | null>(null);

  const originIdeaId = reviewTarget?.originMeta?.ideaId;
  const originClipId = reviewTarget?.originMeta?.clipId;

  // 每次切換目標 Take 重置局部播放與審片狀態
  React.useEffect(() => {
    setIsPlaying(false);
    setPlaybackRate(1);
    setCurrentTime(0);
    setDuration(reviewTarget?.take.durationSec ?? 0);
    setSelectedGates([]);
    setCustomNote("");
    setManualShotId("");
    setLastInjectedShotId(null);
    setStarredTakeId(null);
  }, [reviewTarget?.projectId, reviewTarget?.nodeId, reviewTarget?.take.takeId, reviewTarget?.take.durationSec]);

  // 同步目前結果節點是否已將此 Take 設為主版本
  const currentSelectedTakeId = React.useMemo(() => {
    if (!reviewTarget) return null;
    if (starredTakeId) return starredTakeId;
    if (
      reviewTarget.projectId === currentProjectId &&
      reviewTarget.episodeId === currentEpisodeId
    ) {
      const targetNode = nodes.find((n) => n.id === reviewTarget.nodeId);
      if (targetNode && targetNode.type === "result") {
        return targetNode.data.selectedTakeId;
      }
    }
    return null;
  }, [reviewTarget, starredTakeId, currentProjectId, currentEpisodeId, nodes]);

  // 載入關聯的想法演變分鏡資料，用於時間碼自動反查 SHxx
  React.useEffect(() => {
    if (!reviewTarget || !originIdeaId) {
      setIdeaBundle(null);
      setLoadingIdeaMeta(false);
      return;
    }
    let cancelled = false;
    setLoadingIdeaMeta(true);
    api
      .getIdeaBundle(reviewTarget.projectId, originIdeaId)
      .then((res) => {
        if (!cancelled) setIdeaBundle(res);
      })
      .catch(() => {
        if (!cancelled) setIdeaBundle(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingIdeaMeta(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reviewTarget, originIdeaId]);

  // 抽出該 Clip 對應的所有分鏡（若 clipId 無命中則退回整份分鏡表）
  const clipShots: StoryboardShot[] = React.useMemo(() => {
    const allShots = ideaBundle?.stages.storyboard?.data?.shots ?? [];
    if (allShots.length === 0) return [];
    if (originClipId) {
      const matched = allShots.filter((s) => s.clipId === originClipId);
      if (matched.length > 0) return matched;
    }
    return allShots;
  }, [ideaBundle, originClipId]);

  // 依播放時間碼自動比對 startSec <= t <= endSec（相對於 Clip 開頭自動偏移校正）
  const autoMatchedShot: StoryboardShot | null = React.useMemo(() => {
    if (clipShots.length === 0) return null;
    const baseOffset = clipShots[0]?.startSec ?? 0;
    const localTime = currentTime + baseOffset;

    const byLocal = clipShots.find(
      (s) => localTime >= s.startSec && localTime <= s.endSec
    );
    if (byLocal) return byLocal;

    const byAbs = clipShots.find(
      (s) => currentTime >= s.startSec && currentTime <= s.endSec
    );
    if (byAbs) return byAbs;

    const lastShot = clipShots[clipShots.length - 1];
    if (lastShot && localTime > lastShot.endSec) return lastShot;
    return clipShots[0] ?? null;
  }, [clipShots, currentTime]);

  const activeShot: StoryboardShot | null = React.useMemo(() => {
    if (manualShotId) {
      return clipShots.find((s) => s.shotId === manualShotId) ?? autoMatchedShot;
    }
    return autoMatchedShot;
  }, [manualShotId, clipShots, autoMatchedShot]);

  const togglePlay = React.useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, []);

  const stepTime = React.useCallback((delta: number) => {
    const v = videoRef.current;
    if (!v) return;
    const maxDur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : duration;
    const next = Math.max(0, Math.min(maxDur || 9999, v.currentTime + delta));
    v.pause();
    v.currentTime = next;
    setCurrentTime(next);
  }, [duration]);

  const changePlaybackRate = React.useCallback((rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
  }, []);

  const toggleMute = React.useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (videoRef.current) videoRef.current.muted = next;
      return next;
    });
  }, []);

  const handleFullscreenLandscape = React.useCallback(async () => {
    const el = playerContainerRef.current ?? videoRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        const orientation = screen.orientation as { unlock?: () => void } | undefined;
        orientation?.unlock?.();
        return;
      }
      if (el.requestFullscreen) {
        await el.requestFullscreen();
      }
      const orientation = screen.orientation as
        | { lock?: (mode: string) => Promise<void> }
        | undefined;
      if (orientation?.lock) {
        await orientation.lock("landscape").catch(() => {});
      }
    } catch {
      // 部分瀏覽器不支援 orientation lock，靜默回退即可
    }
  }, []);

  // 桌機審片快捷鍵：Space 播放/暫停、←/→ ±0.25s、Escape 關閉
  React.useEffect(() => {
    if (!reviewTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (e.key === "Escape") {
        if (useIdeaStore.getState().lightboxImage) return;
        e.preventDefault();
        closeReviewRoom();
        return;
      }
      if (isTyping) return;
      if (reviewTarget.take.mediaType !== "video") return;
      if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepTime(-0.25);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepTime(0.25);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [reviewTarget, closeReviewRoom, togglePlay, stepTime]);

  if (!reviewTarget) return null;

  const { take } = reviewTarget;
  const isStarred = currentSelectedTakeId === take.takeId;

  const toggleGate = (gate: string) => {
    setSelectedGates((prev) =>
      prev.includes(gate) ? prev.filter((g) => g !== gate) : [...prev, gate]
    );
  };

  const buildRejectionSnippet = (): string => {
    const tc = formatTimecode(currentTime);
    const parts: string[] = [];
    if (selectedGates.length > 0) {
      const gateLabels = selectedGates.map((id) => {
        const g = CINEMA_CRITIQUE_GATES.find((item) => item.id === id);
        return g ? t(g.zh, g.en) : id;
      });
      parts.push(
        t(`退貨標記：${gateLabels.join("、")}`, `Reject tags: ${gateLabels.join(", ")}`)
      );
    }
    if (customNote.trim()) {
      parts.push(t(`導演備註：${customNote.trim()}`, `Director note: ${customNote.trim()}`));
    }
    if (parts.length === 0) {
      parts.push(
        t(
          "請檢查此時間碼畫面與節奏細節",
          "Review visual and pacing details at this timecode"
        )
      );
    }
    return t(
      `[審片 ${tc}] ${parts.join("；")}`,
      `[Review ${tc}] ${parts.join("; ")}`
    );
  };

  const handleStarTake = async () => {
    setBusyAction("star");
    try {
      const sameEpisode =
        reviewTarget.projectId === currentProjectId &&
        reviewTarget.episodeId === currentEpisodeId;

      if (sameEpisode) {
        const node = nodes.find((n) => n.id === reviewTarget.nodeId);
        if (!node || node.type !== "result") {
          pushToast(
            "warn",
            t(
              "畫布上找不到對應結果節點，請先刷新專案",
              "Target result node not found on canvas — please refresh the project"
            )
          );
          return;
        }
        const nextNode: CanvasNode = {
          ...node,
          data: { ...node.data, selectedTakeId: take.takeId },
        };
        const ok = await patchCanvasSafe({ upsertNodes: [nextNode] });
        if (ok) {
          setStarredTakeId(take.takeId);
          pushToast(
            "success",
            t(`已將 ${take.takeId} 設為精選主版本 ★`, `Starred ${take.takeId} as primary take ★`)
          );
        }
      } else {
        const canvas = await api.getCanvas(reviewTarget.projectId, reviewTarget.episodeId);
        const node = canvas.nodes.find((n) => n.id === reviewTarget.nodeId);
        if (!node || node.type !== "result") {
          pushToast(
            "warn",
            t("目標集數找不到對應結果節點", "Target result node not found in that episode")
          );
          return;
        }
        const nextNode: CanvasNode = {
          ...node,
          data: { ...node.data, selectedTakeId: take.takeId },
        };
        await api.patchCanvas(reviewTarget.projectId, {
          expectedRevision: canvas.revision,
          episodeId: reviewTarget.episodeId,
          upsertNodes: [nextNode],
        });
        setStarredTakeId(take.takeId);
        pushToast(
          "success",
          t(
            `已將 ${take.takeId} 設為該集精選主版本 ★`,
            `Starred ${take.takeId} as primary take for that episode ★`
          )
        );
        if (reviewTarget.projectId === currentProjectId) {
          void refreshProject(currentProjectId, true);
        }
      }
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handlePromoteMaster = async () => {
    setBusyAction("promote");
    try {
      const res = await api.promoteMaster(
        reviewTarget.projectId,
        reviewTarget.nodeId,
        take.takeId,
        undefined,
        reviewTarget.episodeId
      );
      pushToast(
        "success",
        t(
          `已晉升至 04_成品母帶：${res.masterPath}`,
          `Promoted to masters: ${res.masterPath}`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleInjectShotComment = (): StoryboardShot | null => {
    if (!originIdeaId || !activeShot) {
      pushToast(
        "warn",
        t(
          "目前無對應的分鏡血統，請改用「複製退貨紀錄」",
          'No linked storyboard shot — use "Copy 6-Gate Critique" instead'
        )
      );
      return null;
    }
    const snippet = buildRejectionSnippet();
    const existing = shotComments[`${originIdeaId}:${activeShot.shotId}`] || "";
    const merged = existing ? `${existing}\n${snippet}` : snippet;
    setShotComment(originIdeaId, activeShot.shotId, merged);
    setLastInjectedShotId(activeShot.shotId);
    setSelectedGates([]);
    setCustomNote("");
    pushToast(
      "success",
      t(
        `已將 ${formatTimecode(currentTime)} 退貨意見回灌至 ${activeShot.shotNumber} 點評欄！`,
        `Sent ${formatTimecode(currentTime)} critique note to ${activeShot.shotNumber}!`
      )
    );
    return activeShot;
  };

  const handleJumpToShot = async () => {
    if (!originIdeaId || !activeShot) return;
    setBusyAction("jump");
    try {
      if (selectedGates.length > 0 || customNote.trim()) {
        handleInjectShotComment();
      }
      await loadProjectIdeas(reviewTarget.projectId, originIdeaId);
      setActiveStage("storyboard");
      setActiveClipFilter(originClipId || "ALL");
      setFocusedShotId(activeShot.shotId);
      closeReviewRoom();
      setModalOpen(true);
      setActiveMobileTab("ideas");
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyRejectionNote = () => {
    const header = `${reviewTarget.nodeLabel || reviewTarget.nodeId} (${take.takeId})`;
    const text = `${header}\n${buildRejectionSnippet()}`;
    void navigator.clipboard.writeText(text);
    pushToast(
      "info",
      t(
        "已複製含時間碼的六關退貨紀錄至剪貼簿",
        "Copied 6-gate critique note with timecode to clipboard"
      )
    );
  };

  const existingCommentForShot =
    originIdeaId && activeShot
      ? shotComments[`${originIdeaId}:${activeShot.shotId}`] || ""
      : "";

  const clipBaseOffset = clipShots[0]?.startSec ?? 0;

  return (
    <div className="fixed inset-0 z-[75] flex flex-col bg-obsidian/98 text-ink backdrop-blur-md pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      {/* 頂部審片室工具列 */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-stroke bg-surface/95 px-3 py-2.5 sm:px-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="chamfer-sm flex h-8 w-8 items-center justify-center border border-gold-border bg-gold/15 text-gold shrink-0">
            <Clapperboard className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-xs sm:text-sm font-bold text-ink max-w-[180px] sm:max-w-[320px]">
                {reviewTarget.nodeLabel || reviewTarget.nodeId}
              </span>
              <span className="rounded-sm border border-gold-border bg-gold/15 px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold text-gold">
                {take.takeId}
              </span>
              {reviewTarget.episodeName && (
                <span className="border border-stroke bg-panel-high px-1.5 py-0.5 text-[10px] text-zinc-200">
                  {formatDefaultEpisodeName(reviewTarget.episodeName, isEn)}
                </span>
              )}
              {originClipId && (
                <span className="border border-gold-border bg-gold/15 px-1.5 py-0.5 font-mono-tech text-[10px] text-gold">
                  {originClipId}
                  {reviewTarget.originMeta?.promptVersion
                    ? ` · v${reviewTarget.originMeta.promptVersion}`
                    : ""}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[10px] text-zinc-400 font-mono-tech">
              {take.resolution && <span>{take.resolution}</span>}
              {take.durationSec && <span>{take.durationSec}s</span>}
              {typeof take.costCredits === "number" ? (
                <span className="text-gold">
                  {take.costCredits} {t("積分", "cr")}
                </span>
              ) : typeof take.costUsd === "number" ? (
                <span className="text-gold">${take.costUsd.toFixed(3)} USD</span>
              ) : null}
              {take.modelId && <span className="hidden sm:inline truncate">{take.modelId}</span>}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleStarTake()}
            className={`chamfer-sm inline-flex items-center gap-1 border px-2.5 py-1.5 text-xs font-semibold transition-colors min-h-[36px] ${
              isStarred
                ? "border-gold bg-gold/20 text-gold-light gold-border-glow"
                : "border-stroke bg-panel text-zinc-200 hover:border-gold-border hover:text-gold"
            }`}
          >
            {busyAction === "star" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-gold" />
            ) : (
              <Star className={`h-3.5 w-3.5 ${isStarred ? "fill-gold text-gold" : ""}`} />
            )}
            <span className="hidden sm:inline">
              {isStarred ? t("已設精選 Take", "Starred Take") : t("設為精選 Take", "Star Take")}
            </span>
            <span className="sm:hidden">{isStarred ? t("已精選", "Starred") : t("精選", "Star")}</span>
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handlePromoteMaster()}
            className="chamfer-sm inline-flex items-center gap-1 bg-gold px-2.5 py-1.5 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 min-h-[36px] transition-colors"
          >
            {busyAction === "promote" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Award className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">{t("晉升成品母帶 (04_)", "Promote to Master (04_)")}</span>
            <span className="sm:hidden">{t("晉升母帶", "Master")}</span>
          </button>

          <button
            type="button"
            onClick={closeReviewRoom}
            title={t("關閉審片室 (Esc)", "Close Review Room (Esc)")}
            aria-label={t("關閉審片室", "Close Review Room")}
            className="chamfer-sm border border-stroke bg-panel p-2 text-zinc-300 hover:border-signal hover:text-signal-bright transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* 主內容區：手機＆摺疊機縱向（上方 21:9 滿寬播片＋下方六關面板）；桌機 lg 左右分欄 */}
      <div className="flex flex-1 min-h-0 flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
        {/* === 左／上：純黑暗房播放器與香檳金微步播控列 === */}
        <section
          ref={playerContainerRef}
          className="flex flex-col bg-black lg:flex-1 lg:min-w-0 lg:overflow-y-auto border-b lg:border-b-0 lg:border-r border-stroke"
        >
          <div className="relative flex flex-1 items-center justify-center bg-black p-2 sm:p-4 min-h-[210px] sm:min-h-[280px]">
            {take.mediaType === "video" ? (
              <div
                className={`relative flex w-full items-center justify-center overflow-hidden border border-stroke bg-black ${
                  cinemaCrop ? "aspect-[21/9] max-h-[62dvh]" : "max-h-[62dvh]"
                }`}
              >
                <video
                  ref={videoRef}
                  src={take.httpUrl}
                  poster={take.thumbUrl}
                  preload="metadata"
                  playsInline
                  muted={isMuted}
                  onClick={togglePlay}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  onLoadedMetadata={(e) => {
                    const el = e.currentTarget;
                    if (Number.isFinite(el.duration) && el.duration > 0) {
                      setDuration(el.duration);
                    }
                    el.playbackRate = playbackRate;
                  }}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  className="h-full w-full object-contain cursor-pointer"
                />
                {/* 左上角拉絲暗金電影時間碼疊字（固定深底亮字） */}
                <div className="pointer-events-none absolute top-2 left-2 rounded-sm border border-[#B3924D]/75 bg-black/85 px-2 py-0.5 font-mono-tech text-[11px] text-[#D4BA82]">
                  {formatTimecode(currentTime)} / {formatTimecode(duration)}
                  {playbackRate !== 1 ? ` · ${playbackRate}x` : ""}
                </div>
                {activeShot && (
                  <div className="pointer-events-none absolute top-2 right-2 rounded-sm border border-[#B3924D] bg-black/85 px-2 py-0.5 font-mono-tech text-[11px] text-[#D4BA82]">
                    {activeShot.shotNumber} (
                    {Math.max(0, activeShot.startSec - clipBaseOffset).toFixed(1)}s–
                    {Math.max(0, activeShot.endSec - clipBaseOffset).toFixed(1)}s)
                  </div>
                )}
              </div>
            ) : take.mediaType === "image" ? (
              <div className="relative flex flex-col items-center gap-2">
                <img
                  src={take.httpUrl}
                  alt={take.takeId}
                  onClick={() =>
                    openLightbox({
                      url: take.httpUrl,
                      title: `${reviewTarget.nodeLabel || reviewTarget.nodeId} · ${take.takeId}`,
                      subtitle: take.resolution || undefined,
                    })
                  }
                  className="max-h-[58dvh] max-w-full border border-stroke object-contain cursor-zoom-in"
                />
                <button
                  type="button"
                  onClick={() =>
                    openLightbox({
                      url: take.httpUrl,
                      title: `${reviewTarget.nodeLabel || reviewTarget.nodeId} · ${take.takeId}`,
                    })
                  }
                  className="chamfer-sm inline-flex items-center gap-1 border border-gold-border bg-panel px-2.5 py-1 text-xs text-gold hover:bg-gold/15"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                  {t("於全螢幕燈箱放大細節", "Inspect in Lightbox")}
                </button>
              </div>
            ) : (
              <div className="chamfer-card w-full max-w-md border border-stroke bg-panel p-5 space-y-3">
                <div className="flex items-center gap-2 text-sm font-bold text-gold">
                  <Film className="h-4 w-4" />
                  {t("音訊成品試聽", "Audio Take Preview")}
                </div>
                <audio src={take.httpUrl} controls className="w-full" />
              </div>
            )}
          </div>

          {/* 電影播控面板（僅影片模式顯示） */}
          {take.mediaType === "video" && (
            <div className="border-t border-stroke bg-surface/95 p-3 sm:px-4 space-y-2.5 shrink-0">
              {/* 時間碼拖拉條 */}
              <div className="flex items-center gap-2.5">
                <span className="font-mono-tech text-[11px] font-bold text-gold w-[66px] shrink-0">
                  {formatTimecode(currentTime)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={duration > 0 ? duration : 1}
                  step={0.05}
                  value={Math.min(currentTime, duration > 0 ? duration : 1)}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setCurrentTime(next);
                    if (videoRef.current) videoRef.current.currentTime = next;
                  }}
                  className="flex-1 accent-gold h-2 cursor-pointer"
                />
                <span className="font-mono-tech text-[11px] text-zinc-400 w-[66px] text-right shrink-0">
                  {formatTimecode(duration)}
                </span>
              </div>

              {/* 播控按鈕列 */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => stepTime(-0.25)}
                    title={t("倒退 0.25 秒 (←)", "Step back 0.25s (←)")}
                    className="chamfer-sm inline-flex items-center gap-1 border border-stroke bg-panel px-2.5 py-2 text-xs font-mono-tech text-zinc-200 hover:border-gold-border hover:text-gold min-h-[40px] transition-colors"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    -0.25s
                  </button>

                  <button
                    type="button"
                    onClick={togglePlay}
                    title={t("播放 / 暫停 (Space)", "Play / Pause (Space)")}
                    className="chamfer-sm inline-flex items-center justify-center gap-1 bg-gold px-4 py-2 text-xs font-bold text-obsidian hover:bg-gold-light min-h-[40px] min-w-[78px] transition-colors"
                  >
                    {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                    {isPlaying ? t("暫停", "Pause") : t("播放", "Play")}
                  </button>

                  <button
                    type="button"
                    onClick={() => stepTime(0.25)}
                    title={t("快進 0.25 秒 (→)", "Step forward 0.25s (→)")}
                    className="chamfer-sm inline-flex items-center gap-1 border border-stroke bg-panel px-2.5 py-2 text-xs font-mono-tech text-zinc-200 hover:border-gold-border hover:text-gold min-h-[40px] transition-colors"
                  >
                    +0.25s
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={toggleMute}
                    title={isMuted ? t("取消靜音", "Unmute") : t("靜音", "Mute")}
                    className="chamfer-sm border border-stroke bg-panel p-2.5 text-zinc-300 hover:border-gold-border hover:text-gold min-h-[40px] transition-colors"
                  >
                    {isMuted ? (
                      <VolumeX className="h-4 w-4 text-signal-bright" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {/* 倍速 ＋ 21:9 框 ＋ 全螢幕橫屏 */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="flex items-center border border-stroke bg-obsidian p-0.5 text-[11px]">
                    {PLAYBACK_RATES.map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => changePlaybackRate(rate)}
                        className={`chamfer-sm px-2 py-1 font-mono-tech transition-colors ${
                          playbackRate === rate
                            ? "bg-gold text-obsidian font-bold"
                            : "text-zinc-400 hover:text-ink"
                        }`}
                      >
                        {rate}x
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setCinemaCrop((v) => !v)}
                    className={`chamfer-sm border px-2.5 py-1.5 text-[11px] font-semibold min-h-[36px] transition-colors ${
                      cinemaCrop
                        ? "border-gold-border bg-gold/15 text-gold"
                        : "border-stroke bg-panel text-zinc-300"
                    }`}
                  >
                    {cinemaCrop ? t("21:9 電影框", "21:9 Scope") : t("原始比例", "Original")}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleFullscreenLandscape()}
                    title={t("全螢幕橫屏驗片", "Fullscreen landscape review")}
                    className="chamfer-sm inline-flex items-center gap-1 border border-stroke bg-panel px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:border-gold-border hover:text-gold min-h-[36px] transition-colors"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    {t("橫屏全螢幕", "Fullscreen")}
                  </button>
                </div>
              </div>

              <div className="hidden lg:flex items-center justify-between text-[10px] text-zinc-500">
                <span className="font-mono-tech">
                  {t(
                    "快捷鍵：Space 播放/暫停 · ← / → 微步 ±0.25s · Esc 關閉",
                    "Shortcuts: Space Play/Pause · ← / → Step ±0.25s · Esc Close"
                  )}
                </span>
                <span>
                  {t(
                    "建議開啟 0.5x 慢放搭配耳機檢查穿幫與暗夜音軌",
                    "Tip: Use 0.5x speed with headphones to catch glitches and audio artifacts"
                  )}
                </span>
              </div>
            </div>
          )}
        </section>

        {/* === 右／下：六關電影退貨晶片 ＋ originMeta 時間碼反查回灌面板 === */}
        <aside className="flex w-full lg:w-[400px] xl:w-[430px] shrink-0 flex-col bg-surface lg:overflow-y-auto p-3.5 sm:p-4 space-y-4 text-xs">
          {/* 六關退貨晶片 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-gold flex items-center gap-1.5 text-xs">
                <AlertTriangle className="h-4 w-4 text-gold" />
                {t("六關電影退貨晶片（可複選）", "6-Gate Cinema Critique Chips (Multi-Select)")}
              </span>
              {selectedGates.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedGates([])}
                  className="text-[11px] text-zinc-400 hover:text-ink"
                >
                  {t("清除", "Clear")} ({selectedGates.length})
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {CINEMA_CRITIQUE_GATES.map((gate) => {
                const active = selectedGates.includes(gate.id);
                return (
                  <button
                    key={gate.id}
                    type="button"
                    onClick={() => toggleGate(gate.id)}
                    className={`chamfer-sm border px-2.5 py-2.5 text-left text-[11px] font-semibold transition-colors min-h-[42px] ${
                      active
                        ? "border-gold bg-gold/15 text-ink gold-border-glow"
                        : "border-stroke bg-panel text-zinc-300 hover:border-gold-border"
                    }`}
                  >
                    {t(gate.zh, gate.en)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* originMeta 時間碼自動反查 SHxx 區塊 */}
          <div className="chamfer-card border border-gold-border/70 bg-panel p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-gold">
                {t(
                  "時間碼自動反查分鏡（回灌想法演變）",
                  "Timecode Shot Lookup (Idea Evolution)"
                )}
              </span>
              {loadingIdeaMeta && <Loader2 className="h-3.5 w-3.5 animate-spin text-gold" />}
            </div>

            {originIdeaId && clipShots.length > 0 ? (
              <>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>
                      {t("目前時間碼", "Timecode")}{" "}
                      <strong className="font-mono-tech text-gold">
                        {formatTimecode(currentTime)}
                      </strong>
                      {manualShotId
                        ? t("（已手動改選）", " (manual)")
                        : t("（自動對位）", " (auto)")}
                    </span>
                    {manualShotId && (
                      <button
                        type="button"
                        onClick={() => setManualShotId("")}
                        className="text-gold hover:underline"
                      >
                        {t("恢復自動對位", "Reset to Auto")}
                      </button>
                    )}
                  </div>

                  <select
                    value={activeShot?.shotId || ""}
                    onChange={(e) => setManualShotId(e.target.value)}
                    className="w-full border border-stroke bg-obsidian px-2.5 py-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                  >
                    {clipShots.map((s) => {
                      const relStart = Math.max(0, s.startSec - clipBaseOffset);
                      const relEnd = Math.max(relStart, s.endSec - clipBaseOffset);
                      return (
                        <option key={s.shotId} value={s.shotId}>
                          {t(
                            `${s.shotNumber}（${relStart.toFixed(1)}s–${relEnd.toFixed(1)}s · ${s.shotSize}）`,
                            `${s.shotNumber} (${relStart.toFixed(1)}s–${relEnd.toFixed(1)}s · ${s.shotSize})`
                          )}
                          {s.approvalStatus === "approved_locked"
                            ? t(" 🔒已鎖定", " 🔒 Locked")
                            : ""}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {activeShot && (
                  <div className="border border-stroke bg-obsidian p-2.5 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tech font-bold text-gold">
                        {activeShot.shotNumber} · {activeShot.shotSize} ·{" "}
                        {activeShot.cameraMoveSummary}
                      </span>
                      {activeShot.approvalStatus === "approved_locked" && (
                        <span className="inline-flex items-center gap-1 border border-gold-border bg-gold/15 px-1.5 py-0.5 text-[10px] text-gold-light shrink-0">
                          <Lock className="h-3 w-3" />
                          {t("已鎖定", "Locked")}
                        </span>
                      )}
                    </div>
                    <p className="text-zinc-300 line-clamp-2">
                      {activeShot.mainAction ||
                        activeShot.openingFrame ||
                        t("（無動作摘要）", "(No action summary)")}
                    </p>
                    {existingCommentForShot && (
                      <div className="mt-1 border border-gold-border/60 bg-gold/10 p-1.5 text-[10px] text-gold-light whitespace-pre-wrap max-h-20 overflow-y-auto">
                        {t("已有點評：", "Existing note: ")}
                        {existingCommentForShot}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="border border-dashed border-stroke bg-obsidian/70 p-2.5 text-[11px] text-zinc-400 leading-relaxed">
                {loadingIdeaMeta
                  ? t(
                      "正在載入此成片關聯的想法演變分鏡表...",
                      "Loading linked Idea Evolution storyboard..."
                    )
                  : originIdeaId
                  ? t(
                      "尚無對應分鏡資料可反查，您仍可勾選六關晶片後複製退貨紀錄。",
                      "No storyboard shots found for lookup — you can still pick critique gates and copy the note."
                    )
                  : t(
                      "此成片並非從「想法演變」展開（無 originMeta 血統），可勾選六關晶片並複製含時間碼的退貨紀錄。",
                      "This take was not created from Idea Evolution (no originMeta link). Select critique gates and copy the timecoded note."
                    )}
              </div>
            )}
          </div>

          {/* 導演自訂備註框（行動端強制 text-base 防縮放） */}
          <label className="block space-y-1.5">
            <span className="text-[11px] font-medium text-zinc-300">
              {t(
                "補充退貨原因／修訂指令（自動附帶時間碼 ",
                "Rejection notes / revision directive (auto-tagged with "
              )}
              <span className="font-mono-tech text-gold">{formatTimecode(currentTime)}</span>
              {t("）", ")")}
            </span>
            <textarea
              rows={3}
              value={customNote}
              onChange={(e) => setCustomNote(e.target.value)}
              placeholder={t(
                "例如：第 7.5 秒右手持劍突然多出一把副刀，且尾音有烏鴉雜音，改平緩冷風...",
                "e.g. At 7.5s an extra blade appears in the right hand, and there is a crow artifact in the wind tail..."
              )}
              className="w-full border border-stroke bg-obsidian p-2.5 text-base sm:text-xs text-ink placeholder:text-zinc-500 focus:border-gold focus:outline-none"
            />
          </label>

          {/* 動作按鈕區 */}
          {originIdeaId && activeShot ? (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  handleInjectShotComment();
                }}
                className="chamfer-sm flex w-full items-center justify-center gap-1.5 bg-gold py-3 text-xs font-bold text-obsidian hover:bg-gold-light min-h-[44px] transition-colors"
              >
                {lastInjectedShotId === activeShot.shotId ? (
                  <>
                    <Check className="h-4 w-4" />
                    {t(
                      `已回灌至 ${activeShot.shotNumber}（可再追加一則）`,
                      `Sent to ${activeShot.shotNumber} (add another)`
                    )}
                  </>
                ) : (
                  <>
                    <MessageSquarePlus className="h-4 w-4" />
                    {t(
                      `回灌至 ${activeShot.shotNumber} 分鏡點評`,
                      `Send Note to ${activeShot.shotNumber}`
                    )}
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleJumpToShot()}
                className="chamfer-sm flex w-full items-center justify-center gap-1.5 border border-gold-border bg-gold/15 py-2.5 text-xs font-bold text-gold-light hover:bg-gold/25 disabled:opacity-40 min-h-[44px] transition-colors"
              >
                {busyAction === "jump" ? (
                  <Loader2 className="h-4 w-4 animate-spin text-gold" />
                ) : (
                  <ArrowRight className="h-4 w-4" />
                )}
                {t(`前往 ${activeShot.shotNumber} 修改 →`, `Open ${activeShot.shotNumber} →`)}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleCopyRejectionNote}
              className="chamfer-sm flex w-full items-center justify-center gap-1.5 border border-gold-border bg-panel py-3 text-xs font-bold text-gold hover:bg-gold/15 min-h-[44px] transition-colors"
            >
              <Copy className="h-4 w-4" />
              {t("複製六關退貨紀錄（含時間碼）", "Copy 6-Gate Critique (with Timecode)")}
            </button>
          )}
        </aside>
      </div>
    </div>
  );
}
