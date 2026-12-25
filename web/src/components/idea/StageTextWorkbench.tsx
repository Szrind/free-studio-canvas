import React from "react";
import {
  IDEA_STAGE_CHAR_LIMITS,
  type AgentEngineId,
  type IdeaStageParams,
  type IdeaTextStagePayload,
} from "@studio/shared";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  FolderOpen,
  History,
  Save,
  SlidersHorizontal,
  Sparkles,
  Upload,
} from "lucide-react";
import { api, ApiError } from "../../api";
import { useIdeaStore } from "../../ideaStore";
import { useStudioStore } from "../../store";
import { AgentDispatchDock } from "./AgentDispatchDock";

interface StageTextWorkbenchProps {
  projectId: string;
  stage: "prose" | "script";
}

export function StageTextWorkbench({ projectId, stage }: StageTextWorkbenchProps) {
  const {
    bundle,
    scriptsFiles,
    inputDrafts,
    activeRunsByStage,
    streamTextByRunId,
    setInputDraft,
    setActiveStage,
    refreshCurrentBundle,
    trackRun,
  } = useIdeaStore();
  const pushToast = useStudioStore((s) => s.pushToast);

  const meta = bundle?.meta;
  const ideaId = meta?.ideaId || "";
  const curVer = stage === "prose" ? bundle?.stages.prose : bundle?.stages.script;
  const upstreamVer = stage === "script" ? bundle?.stages.prose : null;

  const [inputSource, setInputSource] = React.useState<"upstream" | "paste" | "file">(
    stage === "script" && upstreamVer ? "upstream" : "paste"
  );
  const [selectedFile, setSelectedFile] = React.useState("");
  const [paramsOpen, setParamsOpen] = React.useState(false);
  const [localParams, setLocalParams] = React.useState<IdeaStageParams>(meta?.stageParams ?? {});
  const [editingOutput, setEditingOutput] = React.useState(false);
  const [outputDraft, setOutputDraft] = React.useState("");
  const [viewingVerNum, setViewingVerNum] = React.useState<number | null>(null);
  const [viewingText, setViewingText] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (meta?.stageParams) setLocalParams(meta.stageParams);
  }, [meta?.ideaId, meta?.revision]);

  React.useEffect(() => {
    setViewingVerNum(null);
    setViewingText(null);
    setEditingOutput(false);
    if (stage === "script" && upstreamVer && !inputDrafts[`${ideaId}:script`]) {
      setInputSource("upstream");
    }
  }, [ideaId, stage]);

  if (!meta) return null;

  const draftKey = `${ideaId}:${stage}`;
  const rawInputText =
    inputSource === "upstream" && stage === "script"
      ? upstreamVer?.data.outputText || ""
      : inputDrafts[draftKey] ?? curVer?.data.inputDraftText ?? "";

  const charCount = rawInputText.trim().length;
  const limits = IDEA_STAGE_CHAR_LIMITS[stage];
  const isOverHard = charCount > limits.hard;
  const isOverSoft = charCount > limits.soft && !isOverHard;

  // Stale Banner：上游正文改版但劇本仍源自舊版
  const isStale =
    stage === "script" &&
    Boolean(curVer) &&
    Boolean(meta.currentVersions.prose) &&
    Boolean(meta.derivedFromVersions.script) &&
    (meta.currentVersions.prose ?? 0) > (meta.derivedFromVersions.script ?? 0);

  const activeRun = activeRunsByStage[stage];
  const liveStreamText = activeRun ? streamTextByRunId[activeRun.runId] || "" : "";

  const displayedOutput =
    viewingText !== null
      ? viewingText
      : activeRun && liveStreamText
      ? liveStreamText
      : curVer?.data.outputText || "";

  const handleLoadFile = async (filePath: string) => {
    setSelectedFile(filePath);
    if (!filePath) return;
    try {
      const res = await api.readScriptFileContent(projectId, filePath);
      setInputDraft(ideaId, stage, res.content);
      setInputSource("file");
      pushToast("success", `已載入檔案（${res.content.length} 字）`);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleDropFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setInputDraft(ideaId, stage, text);
    setInputSource("paste");
    pushToast("success", `已匯入本地文字檔「${file.name}」（${text.length} 字）`);
    e.target.value = "";
  };

  const handleDispatch = async (engine: AgentEngineId, model: string, profile: string) => {
    try {
      const res = await api.submitIdeaRun(projectId, ideaId, {
        stage,
        kind: "generate",
        engine,
        model,
        profile,
        inputSource,
        inputFilePath: inputSource === "file" ? selectedFile : undefined,
        inputText: inputSource === "upstream" ? undefined : rawInputText,
        stageParams: localParams,
      });
      trackRun(res.run);
      setViewingVerNum(null);
      setViewingText(null);
      pushToast(
        "info",
        `已派給 ${engine.toUpperCase()} 執行「${stage === "prose" ? "草稿轉正文" : "正文轉劇本"}」`
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === "RUN_IN_PROGRESS") {
        const activeId = String(err.details?.activeRunId || "");
        if (activeId) {
          const existing = await api.getIdeaRun(projectId, ideaId, activeId);
          trackRun(existing.run);
          pushToast("info", "已自動接管正在進行中的編導進度！");
          return;
        }
      }
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveManualOutput = async () => {
    setSaving(true);
    try {
      await api.patchIdeaStage(projectId, ideaId, stage, {
        expectedIdeaRevision: meta.revision,
        inputSource,
        inputDraftText: rawInputText,
        outputText: outputDraft,
        summary: `手動編修${stage === "prose" ? "正文" : "劇本"}`,
      });
      await refreshCurrentBundle(projectId);
      setEditingOutput(false);
      pushToast("success", "已儲存新版並同步 Markdown 交接單！");
    } catch (err) {
      if (err instanceof ApiError && err.code === "REVISION_CONFLICT") {
        pushToast("warn", "遠端版本已更新，已保留您的編輯框內容，請刷新後再儲存。");
        await refreshCurrentBundle(projectId);
      } else {
        pushToast("error", err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSelectHistoryVer = async (verStr: string) => {
    const v = Number.parseInt(verStr, 10);
    if (!Number.isFinite(v) || v === curVer?.version) {
      setViewingVerNum(null);
      setViewingText(null);
      return;
    }
    try {
      const res = await api.getIdeaStageVersion<IdeaTextStagePayload>(
        projectId,
        ideaId,
        stage,
        v
      );
      setViewingVerNum(v);
      setViewingText(res.version.data.outputText);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const historyList = meta.versionHistory[stage] ?? [];
  const nextStageLabel = stage === "prose" ? "正文轉劇本" : "劇本轉分鏡";
  const nextStageKey = stage === "prose" ? "script" : "storyboard";

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-obsidian">
      <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
        {/* Stale Banner（上游改版提醒，絕不自動清空） */}
        {isStale && (
          <div className="flex flex-wrap items-center justify-between gap-2 chamfer-sm border border-gold-border bg-gold/10 px-3 py-2 text-xs text-gold-light">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-gold" />
              <span>
                上游正文已更新至 <strong className="font-mono-tech text-gold">v{meta.currentVersions.prose}</strong>（目前劇本源自{" "}
                <span className="font-mono-tech">v{meta.derivedFromVersions.script}</span>）。舊版會保留於歷史。
              </span>
            </div>
            <button
              onClick={() => setInputSource("upstream")}
              className="chamfer-sm border border-gold bg-gold/20 px-2.5 py-1 text-[11px] font-semibold text-gold hover:bg-gold hover:text-obsidian transition-colors"
            >
              帶入新版正文重算
            </button>
          </div>
        )}

        {/* 頂部單行折疊導演參數膠囊 */}
        <div className="chamfer-sm border border-stroke bg-panel px-3 py-2 text-xs">
          <button
            type="button"
            onClick={() => setParamsOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 text-left"
          >
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <SlidersHorizontal className="h-3.5 w-3.5 text-gold shrink-0" />
              <span className="font-semibold text-ink">導演參數</span>
              <span className="border border-stroke bg-obsidian px-1.5 py-0.5 font-mono-tech text-[11px] text-zinc-200">
                {localParams.episodeLabel || meta.title}
              </span>
              <span className="border border-stroke bg-obsidian px-1.5 py-0.5 font-mono-tech text-[11px] text-zinc-300">
                {stage === "prose"
                  ? `${localParams.targetDurationSec ?? 90}s · ${localParams.genreTone || "暗黑民俗志怪"}`
                  : `${localParams.aspectRatio || "21:9"} · ${
                      localParams.chunkStrategy === "short_10_15s"
                        ? "短段 10-15s"
                        : "長片 25-32s"
                    }`}
              </span>
              {curVer?.loadedSkills?.map((sk) => (
                <span
                  key={sk.id}
                  title={`SHA: ${sk.sha256Short}`}
                  className="border border-gold-border bg-gold/10 px-1.5 py-0.5 font-mono-tech text-[10px] text-gold"
                >
                  {sk.versionLabel}
                </span>
              ))}
            </div>
            {paramsOpen ? (
              <ChevronUp className="h-4 w-4 text-zinc-400 shrink-0" />
            ) : (
              <ChevronDown className="h-4 w-4 text-zinc-400 shrink-0" />
            )}
          </button>

          {paramsOpen && (
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 border-t border-stroke pt-3">
              {stage === "prose" ? (
                <>
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">集數／場次標籤</span>
                    <input
                      value={localParams.episodeLabel || ""}
                      onChange={(e) =>
                        setLocalParams({ ...localParams, episodeLabel: e.target.value })
                      }
                      className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">目標成片時長</span>
                    <select
                      value={localParams.targetDurationSec ?? 90}
                      onChange={(e) =>
                        setLocalParams({
                          ...localParams,
                          targetDurationSec: Number(e.target.value),
                        })
                      }
                      className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    >
                      <option value={60}>60 秒（精煉短劇）</option>
                      <option value={90}>90 秒（單集標準）</option>
                      <option value={120}>120 秒（完整章節）</option>
                      <option value={180}>180 秒（大事件篇）</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">題材基調</span>
                    <input
                      value={localParams.genreTone || ""}
                      onChange={(e) =>
                        setLocalParams({ ...localParams, genreTone: e.target.value })
                      }
                      className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                      placeholder="暗黑民俗志怪"
                    />
                  </label>
                  <div className="flex flex-col justify-center gap-1.5 pt-2">
                    <label className="inline-flex items-center gap-2 text-zinc-300">
                      <input
                        type="checkbox"
                        checked={localParams.includeWorldBible !== false}
                        onChange={(e) =>
                          setLocalParams({
                            ...localParams,
                            includeWorldBible: e.target.checked,
                          })
                        }
                        className="accent-gold"
                      />
                      唯讀掛載世界觀活文檔
                    </label>
                    <label className="inline-flex items-center gap-2 text-zinc-300">
                      <input
                        type="checkbox"
                        checked={Boolean(localParams.isFirstEpisode)}
                        onChange={(e) =>
                          setLocalParams({
                            ...localParams,
                            isFirstEpisode: e.target.checked,
                          })
                        }
                        className="accent-gold"
                      />
                      首集 EP001 四前提模式
                    </label>
                  </div>
                </>
              ) : (
                <>
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">目標畫幅</span>
                    <select
                      value={localParams.aspectRatio || "21:9"}
                      onChange={(e) =>
                        setLocalParams({
                          ...localParams,
                          aspectRatio: e.target.value as "21:9" | "16:9" | "9:16",
                        })
                      }
                      className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    >
                      <option value="21:9">21:9 電影寬銀幕</option>
                      <option value="16:9">16:9 橫屏</option>
                      <option value="9:16">9:16 豎屏短劇</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">切段策略</span>
                    <select
                      value={localParams.chunkStrategy || "long_25_32s"}
                      onChange={(e) =>
                        setLocalParams({
                          ...localParams,
                          chunkStrategy: e.target.value as "long_25_32s" | "short_10_15s",
                        })
                      }
                      className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    >
                      <option value="long_25_32s">長片少斷點（25–32s 主力）</option>
                      <option value="short_10_15s">短段精控（10–15s）</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">單集預算秒數</span>
                    <input
                      type="number"
                      min={15}
                      max={300}
                      value={localParams.budgetSec ?? 90}
                      onChange={(e) =>
                        setLocalParams({
                          ...localParams,
                          budgetSec: Number(e.target.value) || 90,
                        })
                      }
                      className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">壓縮載體偏好</span>
                    <select
                      value={localParams.compressionCarrier || "physical_evidence"}
                      onChange={(e) =>
                        setLocalParams({
                          ...localParams,
                          compressionCarrier: e.target.value as
                            | "physical_evidence"
                            | "vo_flashback",
                        })
                      }
                      className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    >
                      <option value="physical_evidence">實物證據與動作優先</option>
                      <option value="vo_flashback">允許 [VO] 閃回壓縮</option>
                    </select>
                  </label>
                </>
              )}
            </div>
          )}
        </div>

        {/* 主區：桌機左右雙欄（輸入 / 輸出），手機垂直流 */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* 左側：三合一輸入區 */}
          <div className="flex flex-col chamfer-card border border-stroke bg-panel p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-ink flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-gold" />
                {stage === "prose" ? "輸入靈感草稿 / 大綱" : "輸入小說正文"}
              </div>
              <div className="inline-flex chamfer-sm border border-stroke bg-obsidian p-0.5 text-[11px]">
                {stage === "script" && (
                  <button
                    type="button"
                    onClick={() => setInputSource("upstream")}
                    className={`px-2 py-1 transition-colors ${
                      inputSource === "upstream"
                        ? "bg-gold text-obsidian font-semibold"
                        : "text-zinc-400 hover:text-ink"
                    }`}
                  >
                    沿用正文 {upstreamVer ? `v${upstreamVer.version}` : "(空)"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setInputSource("paste")}
                  className={`px-2 py-1 transition-colors ${
                    inputSource === "paste"
                      ? "bg-gold text-obsidian font-semibold"
                      : "text-zinc-400 hover:text-ink"
                  }`}
                >
                  貼上／手寫
                </button>
                <button
                  type="button"
                  onClick={() => setInputSource("file")}
                  className={`px-2 py-1 transition-colors ${
                    inputSource === "file"
                      ? "bg-gold text-obsidian font-semibold"
                      : "text-zinc-400 hover:text-ink"
                  }`}
                >
                  專案檔案
                </button>
              </div>
            </div>

            {inputSource === "file" && (
              <div className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-gold shrink-0" />
                <select
                  value={selectedFile}
                  onChange={(e) => void handleLoadFile(e.target.value)}
                  className="flex-1 rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                >
                  <option value="">選擇 03_劇本與分鏡交接單/ 或世界觀檔案...</option>
                  {scriptsFiles.map((f) => (
                    <option key={f.path} value={f.path}>
                      {f.label} ({Math.max(1, Math.round(f.sizeBytes / 1024))} KB)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <textarea
              rows={11}
              readOnly={inputSource === "upstream"}
              value={rawInputText}
              onChange={(e) => setInputDraft(ideaId, stage, e.target.value)}
              placeholder={
                stage === "prose"
                  ? "輸入點子、條列劇情草稿或用手機語音輸入靈感..."
                  : inputSource === "upstream"
                  ? "尚未完成 Stage 1 正文，可切換「貼上／手寫」或「專案檔案」直接獨立跳關！"
                  : "直接貼上單集小說正文即可獨立轉成影視劇本..."
              }
              className="w-full flex-1 resize-y rounded-sm border border-stroke bg-obsidian p-3 text-base sm:text-xs leading-relaxed text-ink placeholder:text-zinc-500 focus:border-gold focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <label className="inline-flex cursor-pointer items-center gap-1.5 chamfer-sm border border-stroke bg-obsidian px-2.5 py-1 text-zinc-300 hover:border-gold-border hover:text-gold transition-colors">
                <Upload className="h-3.5 w-3.5" />
                匯入 .md / .txt
                <input
                  type="file"
                  accept=".md,.txt,.json"
                  onChange={handleDropFile}
                  className="hidden"
                />
              </label>

              <span
                className={`font-mono-tech ${
                  isOverHard
                    ? "text-signal-bright font-semibold"
                    : isOverSoft
                    ? "text-gold"
                    : "text-zinc-400"
                }`}
              >
                {charCount.toLocaleString()} / {limits.hard.toLocaleString()} 字
                {isOverHard
                  ? "（超過硬上限，請分段）"
                  : isOverSoft
                  ? "（偏長，建議單集切分）"
                  : ""}
              </span>
            </div>
          </div>

          {/* 右側：生成結果與版本檢視／手動編修 */}
          <div className="flex flex-col chamfer-card border border-stroke bg-panel p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                <Sparkles className="h-3.5 w-3.5 text-gold" />
                {stage === "prose" ? "產出正文" : "產出 AI 影視劇本"}
                {curVer && (
                  <span className="border border-gold-border bg-gold/15 px-1.5 py-0.5 font-mono-tech text-[10px] text-gold">
                    v{viewingVerNum ?? curVer.version}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {historyList.length > 1 && (
                  <div className="inline-flex items-center gap-1">
                    <History className="h-3.5 w-3.5 text-zinc-400" />
                    <select
                      value={viewingVerNum ?? curVer?.version ?? ""}
                      onChange={(e) => void handleSelectHistoryVer(e.target.value)}
                      className="rounded-sm border border-stroke bg-obsidian px-2 py-1 text-base sm:text-[11px] font-mono-tech text-zinc-200 focus:border-gold focus:outline-none"
                    >
                      {historyList
                        .slice()
                        .reverse()
                        .map((h) => (
                          <option key={h.version} value={h.version}>
                            v{h.version} ({h.author})
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                {displayedOutput && !editingOutput && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(displayedOutput);
                        pushToast("info", "已複製到剪貼簿");
                      }}
                      className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-2 py-1 text-[11px] text-zinc-300 hover:border-gold-border hover:text-ink transition-colors"
                    >
                      <Copy className="h-3 w-3" />
                      複製
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOutputDraft(displayedOutput);
                        setEditingOutput(true);
                      }}
                      className="chamfer-sm border border-stroke bg-obsidian px-2 py-1 text-[11px] text-zinc-200 hover:border-gold-border hover:text-gold transition-colors"
                    >
                      手動微調
                    </button>
                  </>
                )}
              </div>
            </div>

            {editingOutput ? (
              <div className="flex flex-1 flex-col space-y-2">
                <textarea
                  rows={11}
                  value={outputDraft}
                  onChange={(e) => setOutputDraft(e.target.value)}
                  className="w-full flex-1 rounded-sm border border-gold bg-obsidian p-3 text-base sm:text-xs leading-relaxed text-ink focus:outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingOutput(false)}
                    className="chamfer-sm border border-stroke bg-obsidian px-3 py-1.5 text-xs text-zinc-300 hover:text-ink"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveManualOutput()}
                    className="inline-flex items-center gap-1.5 chamfer-sm bg-gold px-3.5 py-1.5 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors"
                  >
                    <Save className="h-3.5 w-3.5" />
                    儲存為新版
                  </button>
                </div>
              </div>
            ) : displayedOutput ? (
              <div className="min-h-[240px] max-h-[420px] flex-1 overflow-y-auto whitespace-pre-wrap rounded-sm border border-stroke bg-obsidian p-3 text-sm sm:text-xs leading-relaxed text-zinc-200">
                {displayedOutput}
              </div>
            ) : (
              <div className="flex min-h-[240px] flex-1 flex-col items-center justify-center rounded-sm border border-dashed border-stroke bg-obsidian/60 p-6 text-center text-xs text-zinc-500">
                <p>尚未產出{stage === "prose" ? "正文" : "劇本"}。</p>
                <p className="mt-1">
                  在左側輸入內容後，於下方選擇 <strong className="text-gold">Hermes</strong> 或{" "}
                  <strong className="text-ink">AGY</strong> 即可生成。
                </p>
              </div>
            )}

            {/* 層級建議下一步 CTA（只建議不強制） */}
            {curVer && !activeRun && (
              <div className="flex flex-wrap items-center justify-between gap-2 chamfer-sm border border-gold-border bg-gold/10 px-3 py-2 text-xs">
                <div className="flex items-center gap-1.5 text-gold-light">
                  <Check className="h-4 w-4 text-gold shrink-0" />
                  <span>
                    {stage === "prose" ? "正文" : "劇本"}{" "}
                    <span className="font-mono-tech text-gold">v{curVer.version}</span> 就緒（
                    <span className="font-mono-tech">{curVer.data.wordCount}</span> 字，已同步
                    `03_劇本與分鏡交接單/`）
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveStage(nextStageKey)}
                  className="inline-flex items-center gap-1 chamfer-sm bg-gold px-3 py-1.5 font-bold text-obsidian hover:bg-gold-light transition-colors"
                >
                  <span>建議下一步：前往「{nextStageLabel}」</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <AgentDispatchDock
        projectId={projectId}
        ideaId={ideaId}
        stage={stage}
        primaryLabel={stage === "prose" ? "草稿轉正文" : "正文轉劇本"}
        disabled={charCount === 0 || isOverHard}
        disabledHint={
          isOverHard
            ? `超過 ${limits.hard.toLocaleString()} 字硬上限`
            : charCount === 0
            ? "請先輸入文字"
            : undefined
        }
        onDispatch={handleDispatch}
      />
    </div>
  );
}
