import React from "react";
import type { IdeaStage } from "@studio/shared";
import {
  Lightbulb,
  Loader2,
  Lock,
  Minimize2,
  Palette,
  Plus,
  X,
  Check,
  Sparkles,
  WifiOff,
  Trash2,
} from "lucide-react";
import { useI18n } from "../../i18n";
import { useIdeaStore } from "../../ideaStore";
import { useStudioStore } from "../../store";
import { StageTextWorkbench } from "./StageTextWorkbench";
import { StoryboardWorkbench } from "./StoryboardWorkbench";
import { FinalPromptsWorkbench } from "./FinalPromptsWorkbench";

interface IdeaEvolutionModalProps {
  /** "modal" 用於桌機全幅彈窗（附最小化膠囊）；"embedded" 用於 MobileShell 行動分頁零重複程式碼 */
  displayVariant: "modal" | "embedded";
  onExportedToCanvas?: () => void;
}

const STAGES: Array<{
  id: IdeaStage;
  step: string;
  label: string;
  enLabel: string;
  shortLabel: string;
  enShortLabel: string;
}> = [
  { id: "prose", step: "01", label: "草稿轉正文", enLabel: "Draft → Prose", shortLabel: "草稿→正文", enShortLabel: "Prose" },
  { id: "script", step: "02", label: "正文轉劇本", enLabel: "Prose → Script", shortLabel: "正文→劇本", enShortLabel: "Script" },
  { id: "storyboard", step: "03", label: "劇本轉分鏡", enLabel: "Script → Board", shortLabel: "劇本→分鏡", enShortLabel: "Board" },
  { id: "prompts", step: "04", label: "完整提示詞", enLabel: "Final Prompts", shortLabel: "完整提示詞", enShortLabel: "Prompts" },
];

export function IdeaEvolutionModal({
  displayVariant,
  onExportedToCanvas,
}: IdeaEvolutionModalProps) {
  const { currentProjectId, currentEpisodeId, activeStyle, setStyleModalOpen, pushToast } =
    useStudioStore();
  const {
    modalOpen,
    minimized,
    activeStage,
    ideas,
    currentIdeaId,
    bundle,
    loadingIdea,
    activeRunsByStage,
    offlineDrafts,
    setModalOpen,
    setMinimized,
    setActiveStage,
    loadProjectIdeas,
    selectIdea,
    createIdeaAndSelect,
    setInputDraft,
    removeOfflineDraft,
    refreshOfflineDrafts,
  } = useIdeaStore();

  const [newTitleOpen, setNewTitleOpen] = React.useState(false);
  const [newTitleInput, setNewTitleInput] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const { t, isEn } = useI18n();

  const isVisible = displayVariant === "embedded" ? true : modalOpen;

  React.useEffect(() => {
    if (!currentProjectId || !isVisible) return;
    refreshOfflineDrafts();
    void loadProjectIdeas(currentProjectId);
  }, [currentProjectId, isVisible, loadProjectIdeas, refreshOfflineDrafts]);

  const activeRunList = Object.values(activeRunsByStage).filter(Boolean);
  const hasPendingDiff = Boolean(bundle?.pendingProposal);

  // 桌機最小化浮動進度膠囊
  if (displayVariant === "modal" && !modalOpen) {
    if (minimized || activeRunList.length > 0 || hasPendingDiff) {
      const topRun = activeRunList[0];
      return (
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="fixed bottom-4 left-4 z-40 hidden lg:inline-flex items-center gap-2 chamfer-sm border border-gold-border bg-surface/95 px-4 py-2 text-xs font-semibold text-gold-light gold-border-glow backdrop-blur hover:bg-panel-high transition-colors"
        >
          {topRun ? (
            <Loader2 className="h-4 w-4 animate-spin text-gold" />
          ) : (
            <Lightbulb className="h-4 w-4 text-gold" />
          )}
          <span className="font-mono-tech">
            {t("想法演變", "Idea Evolution")}
            {topRun
              ? ` · ${topRun.engine.toUpperCase()} ${topRun.progressPct}%`
              : hasPendingDiff
              ? t(" · 有待審核分鏡 DIFF", " · Pending Board DIFF")
              : t("（已縮小）", " (minimized)")}
          </span>
        </button>
      );
    }
    return null;
  }

  if (!currentProjectId) return null;

  const handleCreateIdea = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const title = newTitleInput.trim();
    if (!title) return;
    setCreating(true);
    try {
      await createIdeaAndSelect(currentProjectId, title, currentEpisodeId);
      setNewTitleInput("");
      setNewTitleOpen(false);
      pushToast(
        "success",
        t(`已建立想法演變單「${title}」`, `Created idea board "${title}"`)
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const handleImportOfflineDraft = async (draftId: string, text: string, mode: "new" | "append") => {
    if (mode === "new" || !currentIdeaId) {
      const title = `${t("離線靈感_", "Offline_Idea_")}${new Date().toISOString().slice(5, 16).replace("T", "_")}`;
      const newId = await createIdeaAndSelect(currentProjectId, title);
      if (newId) {
        setInputDraft(newId, "prose", text);
        setActiveStage("prose");
        removeOfflineDraft(draftId);
        pushToast(
          "success",
          t(
            "已將離線靈感建立為新演變單草稿！",
            "Created a new idea board from your offline draft!"
          )
        );
      }
    } else {
      const prev = useIdeaStore.getState().inputDrafts[`${currentIdeaId}:prose`] || "";
      setInputDraft(currentIdeaId, "prose", prev ? `${prev}\n\n${text}` : text);
      setActiveStage("prose");
      removeOfflineDraft(draftId);
      pushToast(
        "success",
        t(
          "已附貼離線靈感至目前演變單草稿（未覆蓋原稿）！",
          "Appended offline note to current draft without overwriting existing text!"
        )
      );
    }
  };

  const meta = bundle?.meta;
  const lockedFilmLook = activeStyle?.activeFilmLook ?? null;
  const lockedCamCount = activeStyle?.activeCameraStyles.length ?? 0;
  const hasDirectorNote = Boolean(activeStyle?.profile.customDirectorNote.trim());
  const hasLockedStyle = Boolean(
    lockedFilmLook || lockedCamCount > 0 || hasDirectorNote
  );
  const lockedLookName = lockedFilmLook
    ? isEn && lockedFilmLook.enName
      ? lockedFilmLook.enName
      : lockedFilmLook.name
    : "";
  const styleBtnLabel = lockedFilmLook
    ? `${lockedLookName}${
        lockedCamCount > 0
          ? isEn
            ? ` + ${lockedCamCount} cam${lockedCamCount > 1 ? "s" : ""}`
            : ` ＋ ${lockedCamCount} 運鏡`
          : ""
      }`
    : lockedCamCount > 0
    ? t(
        `${lockedCamCount} 種運鏡基準`,
        `${lockedCamCount} camera baseline${lockedCamCount > 1 ? "s" : ""}`
      )
    : hasDirectorNote
    ? t("自訂導演視覺備註", "Custom director note")
    : t("選擇電影／鏡頭風格", "Select Style / Camera");

  const innerContent = (
    <div
      className={
        displayVariant === "modal"
          ? "flex h-full w-full max-w-[1480px] mx-auto flex-col chamfer-card border border-gold-border bg-surface shadow-2xl gold-border-glow overflow-hidden"
          : "flex h-full w-full flex-col bg-obsidian overflow-hidden"
      }
    >
      {/* 頂部工作台標頭：標題 + 多演變單切換 + 新建 + 縮小/關閉 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stroke bg-surface px-3 py-2.5 sm:px-4 shrink-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-bold text-ink shrink-0">
            <Lightbulb className="h-4 w-4 text-gold" />
            <span>{t("想法演變", "Idea Evolution")}</span>
          </div>

          {ideas.length > 0 && (
            <select
              value={currentIdeaId || ""}
              onChange={(e) => void selectIdea(currentProjectId, e.target.value)}
              className="max-w-[180px] sm:max-w-[260px] truncate rounded-sm border border-stroke bg-obsidian px-2.5 py-1 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
            >
              {ideas.map((item) => (
                <option key={item.ideaId} value={item.ideaId}>
                  {item.title}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setNewTitleOpen((v) => !v)}
            className="inline-flex items-center gap-1 chamfer-sm border border-gold-border bg-gold/15 px-2.5 py-1 text-xs font-semibold text-gold hover:bg-gold hover:text-obsidian transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("新想法", "New Idea")}
          </button>

          <button
            type="button"
            onClick={() => setStyleModalOpen(true)}
            title={t(
              "開啟電影風格 × 鏡頭語言視覺預覽庫（選定後 AI 編導全鏈路自動參照）",
              "Open 34×32 Film Style & Camera Motion Library (synced to AI directors)"
            )}
            className={`inline-flex items-center gap-1.5 chamfer-sm border px-2.5 py-1 text-xs font-medium max-w-[240px] sm:max-w-[300px] transition-colors ${
              hasLockedStyle
                ? "border-gold-border bg-gold/15 text-gold hover:bg-gold hover:text-obsidian"
                : "border-stroke bg-panel text-zinc-300 hover:border-gold-border hover:text-gold"
            }`}
          >
            {hasLockedStyle ? (
              <Lock className="h-3 w-3 shrink-0" />
            ) : (
              <Palette className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate">
              {hasLockedStyle
                ? `${t("風格基準：", "Style: ")}${styleBtnLabel}`
                : styleBtnLabel}
            </span>
          </button>
        </div>

        {displayVariant === "modal" && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMinimized(true)}
              title={t(
                "縮小為左下浮動進度膠囊，先回畫布操作",
                "Minimize to floating pill and return to canvas"
              )}
              className="chamfer-sm border border-stroke bg-panel p-1.5 text-zinc-400 hover:border-gold-border hover:text-gold transition-colors"
            >
              <Minimize2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              title={t("關閉", "Close")}
              className="chamfer-sm border border-stroke bg-panel p-1.5 text-zinc-400 hover:border-signal hover:text-ink transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {/* 內嵌新建演變單表單（零 window.prompt） */}
      {newTitleOpen && (
        <form
          onSubmit={(e) => void handleCreateIdea(e)}
          className="flex flex-wrap items-center gap-2 border-b border-stroke bg-panel px-3 py-2 sm:px-4 text-xs shrink-0"
        >
          <input
            autoFocus
            value={newTitleInput}
            onChange={(e) => setNewTitleInput(e.target.value)}
            placeholder={t(
              "輸入新演變單名稱（例如：EP01_雨夜老巷）...",
              "New idea board title (e.g. EP01_Rainy_Alley)..."
            )}
            className="flex-1 min-w-[200px] rounded-sm border border-gold-border bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
          />
          <button
            type="submit"
            disabled={creating || !newTitleInput.trim()}
            className="chamfer-sm bg-gold px-3.5 py-1.5 font-semibold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors"
          >
            {t("建立", "Create")}
          </button>
          <button
            type="button"
            onClick={() => setNewTitleOpen(false)}
            className="chamfer-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-zinc-400 hover:text-ink"
          >
            {t("取消", "Cancel")}
          </button>
        </form>
      )}

      {/* 離線靈感速記匯入提示條（絕不靜默覆蓋原稿） */}
      {offlineDrafts.length > 0 && (
        <div className="border-b border-gold-border bg-gold/10 px-3 py-2 text-xs text-gold-light space-y-1.5 shrink-0">
          <div className="flex items-center gap-1.5 font-semibold text-gold">
            <WifiOff className="h-3.5 w-3.5" />
            {t(
              `偵測到 ${offlineDrafts.length} 則離線速記靈感（來自離線時暫存的備忘）`,
              `Found ${offlineDrafts.length} offline quick note${offlineDrafts.length > 1 ? "s" : ""} saved while offline`
            )}
          </div>
          {offlineDrafts.slice(0, 2).map((d) => (
            <div
              key={d.id}
              className="flex flex-wrap items-center justify-between gap-2 chamfer-sm border border-stroke bg-obsidian/80 px-2.5 py-1.5"
            >
              <span className="truncate max-w-[240px] sm:max-w-md text-[11px] text-zinc-200">
                {d.text}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleImportOfflineDraft(d.id, d.text, "new")}
                  className="chamfer-sm bg-gold px-2 py-1 text-[10px] font-semibold text-obsidian hover:bg-gold-light"
                >
                  {t("建新演變單", "New Board")}
                </button>
                {currentIdeaId && (
                  <button
                    type="button"
                    onClick={() => void handleImportOfflineDraft(d.id, d.text, "append")}
                    className="chamfer-sm border border-gold-border bg-panel px-2 py-1 text-[10px] text-gold hover:bg-panel-high"
                  >
                    {t("附貼至目前草稿", "Append to Draft")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => removeOfflineDraft(d.id)}
                  className="p-1 text-zinc-400 hover:text-signal-bright"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 四段獨立直達管線列（不鎖死前置） */}
      {meta && (
        <div className="grid grid-cols-4 border-b border-stroke bg-obsidian text-xs shrink-0">
          {STAGES.map((st) => {
            const active = activeStage === st.id;
            const verNum = meta.currentVersions[st.id];
            const running = Boolean(activeRunsByStage[st.id]);
            const isStaleStage =
              (st.id === "script" &&
                (meta.currentVersions.prose ?? 0) > (meta.derivedFromVersions.script ?? 999)) ||
              (st.id === "storyboard" &&
                (meta.currentVersions.script ?? 0) >
                  (meta.derivedFromVersions.storyboard ?? 999)) ||
              (st.id === "prompts" &&
                (meta.currentVersions.storyboard ?? 0) >
                  (meta.derivedFromVersions.prompts ?? 999));

            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setActiveStage(st.id)}
                className={`relative flex items-center justify-center gap-1.5 px-1.5 py-2.5 font-medium transition-colors ${
                  active
                    ? "border-b-2 border-gold bg-gold/10 text-gold"
                    : "text-zinc-400 hover:bg-panel/60 hover:text-ink"
                }`}
              >
                {running ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-gold shrink-0" />
                ) : verNum ? (
                  <Check className="h-3 w-3 text-gold shrink-0 hidden sm:inline" />
                ) : null}
                <span className="hidden sm:inline">
                  <span className="font-mono-tech text-[10px] mr-1 opacity-75">{st.step}</span>
                  {isEn ? st.enLabel : st.label}
                </span>
                <span className="sm:hidden text-[11px] truncate">
                  {isEn ? st.enShortLabel : st.shortLabel}
                </span>
                {verNum && (
                  <span className="hidden md:inline border border-stroke bg-panel px-1 text-[10px] font-mono-tech text-zinc-300">
                    v{verNum}
                  </span>
                )}
                {isStaleStage && (
                  <span
                    title={t("上游已更新", "Upstream updated")}
                    className="h-2 w-2 rounded-full bg-gold shrink-0"
                  />
                )}
                {st.id === "storyboard" && hasPendingDiff && (
                  <span className="rounded-sm bg-gold px-1.5 py-0.5 font-mono-tech text-[9px] font-bold text-obsidian">
                    DIFF
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* 主內容工作區 */}
      {loadingIdea && !bundle ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-xs text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin text-gold" />
          {t("正在載入想法演變單...", "Loading idea board...")}
        </div>
      ) : !meta ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center space-y-3 obsidian-grid">
          <div className="flex h-12 w-12 items-center justify-center chamfer-card border border-gold-border bg-gold/10 text-gold gold-border-glow">
            <Sparkles className="h-6 w-6" />
          </div>
          <div className="text-sm font-semibold text-ink">
            {t("建立本專案的第一份「想法演變」單", "Create Your First Idea Evolution Board")}
          </div>
          <p className="max-w-md text-xs text-zinc-400 leading-relaxed">
            {isEn ? (
              <>
                Evolve rough notes step-by-step through{" "}
                <strong className="text-gold">
                  [Draft → Prose] → [Prose → Script] → [Script → Storyboard] → [Final Prompts]
                </strong>
                , jump straight into any stage, and dispatch your configured{" "}
                <strong className="text-ink">AI Director LLM</strong> to revise shots or compile prompts.
              </>
            ) : (
              <>
                可從零散靈感一路演進{" "}
                <strong className="text-gold">
                  [草稿轉正文] → [正文轉劇本] → [劇本轉分鏡] → [完整提示詞]
                </strong>
                ，也能隨時跳關直接貼正文或劇本，並指派你的{" "}
                <strong className="text-ink">AI 編導引擎</strong> 修訂分鏡與編譯提示詞。
              </>
            )}
          </p>
          <form
            onSubmit={(e) => void handleCreateIdea(e)}
            className="flex w-full max-w-sm gap-2 pt-1"
          >
            <input
              value={newTitleInput}
              onChange={(e) => setNewTitleInput(e.target.value)}
              placeholder={t("例如：EP01_雨夜老巷初遇", "e.g. EP01_Rainy_Alley_Opening")}
              className="flex-1 rounded-sm border border-stroke bg-obsidian px-3 py-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
            />
            <button
              type="submit"
              disabled={creating || !newTitleInput.trim()}
              className="chamfer-sm bg-gold px-4 py-2 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors"
            >
              {t("開始演變", "Start")}
            </button>
          </form>
        </div>
      ) : activeStage === "prose" || activeStage === "script" ? (
        <StageTextWorkbench projectId={currentProjectId} stage={activeStage} />
      ) : activeStage === "storyboard" ? (
        <StoryboardWorkbench projectId={currentProjectId} />
      ) : (
        <FinalPromptsWorkbench
          projectId={currentProjectId}
          onExportedToCanvas={() => {
            if (displayVariant === "modal") setModalOpen(false);
            onExportedToCanvas?.();
          }}
        />
      )}
    </div>
  );

  if (displayVariant === "embedded") {
    return innerContent;
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm p-2 sm:p-4">
      {innerContent}
    </div>
  );
}
