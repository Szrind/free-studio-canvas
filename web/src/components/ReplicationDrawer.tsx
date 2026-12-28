import React from "react";
import {
  X,
  Scissors,
  Upload,
  Link2,
  FolderOpen,
  Wand2,
  Grid2x2,
  Music,
  Loader2,
  FileJson,
} from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import { useIdeaStore } from "../ideaStore";
import { useStudioStore } from "../store";
import { getPresetDisplayName } from "../utils/modelDisplay";
import { RenoiseMediaBrowser } from "./RenoiseMediaBrowser";

export function ReplicationDrawer() {
  const {
    drawerOpen,
    setDrawerOpen,
    currentProjectId,
    currentEpisodeId,
    revision,
    analyses,
    manifest,
    presets,
    refreshProject,
    pushToast,
  } = useStudioStore();

  const videoPresets = React.useMemo(
    () => presets.filter((p) => p.kind === "video" && p.enabled !== false),
    [presets]
  );

  const [tab, setTab] = React.useState<"analyze" | "results" | "assets" | "renoise">("analyze");
  const [sourceUrl, setSourceUrl] = React.useState("");
  const [localPath, setLocalPath] = React.useState("");
  const [threshold, setThreshold] = React.useState("0.28");
  const [minShot, setMinShot] = React.useState("0.8");
  const [busy, setBusy] = React.useState(false);
  const { t, isEn } = useI18n();
  const [includeImg, setIncludeImg] = React.useState(false);
  const [includeVid, setIncludeVid] = React.useState(true);
  const [videoPresetId, setVideoPresetId] = React.useState("venice.happywan_r2v");
  const [selectedAnalysisId, setSelectedAnalysisId] = React.useState<string | null>(null);
  const [renoiseJsonText, setRenoiseJsonText] = React.useState("");

  React.useEffect(() => {
    if (!selectedAnalysisId && analyses.length > 0) {
      setSelectedAnalysisId(analyses[0].analysisId);
    }
  }, [analyses, selectedAnalysisId]);

  if (!drawerOpen || !currentProjectId) return null;

  const activeAnalysis =
    analyses.find((a) => a.analysisId === selectedAnalysisId) ?? analyses[0];

  const handleAnalyzeUrlOrPath = async (mode: "url" | "path") => {
    setBusy(true);
    try {
      const res = await api.analyzeVideoUrlOrPath(currentProjectId, {
        ...(mode === "url" ? { sourceUrl: sourceUrl.trim() } : { localVideoPath: localPath.trim() }),
        sceneThreshold: Number(threshold) || 0.28,
        minShotDurationSec: Number(minShot) || 0.8,
      });
      await refreshProject(currentProjectId, true);
      setSelectedAnalysisId(res.analysisId);
      setTab("results");
      pushToast(
        "success",
        t(
          `拉片完成！偵測出 ${res.shots.length} 鏡與 ${res.contactSheets.length} 張 2x2 拼圖`,
          `Breakdown complete: ${res.shots.length} shots & ${res.contactSheets.length} 2x2 grids detected`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUploadVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("sceneThreshold", threshold);
      fd.append("minShotDurationSec", minShot);
      fd.append("file", file);
      const res = await api.analyzeVideoUpload(currentProjectId, fd);
      await refreshProject(currentProjectId, true);
      setSelectedAnalysisId(res.analysisId);
      setTab("results");
      pushToast(
        "success",
        t(
          `上傳拉片完成！偵測出 ${res.shots.length} 鏡`,
          `Upload breakdown complete: ${res.shots.length} shots detected`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  };

  const handleBuildCanvas = async () => {
    if (!activeAnalysis) return;
    setBusy(true);
    try {
      const res = await api.buildCanvasFromAnalysis(currentProjectId, activeAnalysis.analysisId, {
        expectedRevision: revision,
        episodeId: currentEpisodeId,
        includeImageNodes: includeImg,
        includeVideoNodes: includeVid,
        defaultVideoPresetId: videoPresetId,
      });
      await refreshProject(currentProjectId, true, currentEpisodeId);
      pushToast(
        "success",
        t(
          `已一鍵展開 ${res.createdNodeIds.length} 個畫布節點！`,
          `Created ${res.createdNodeIds.length} canvas nodes!`
        )
      );
      setDrawerOpen(false);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUploadAsset = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("assetRole", "character");
      fd.append("addToCanvas", "true");
      fd.append("episodeId", currentEpisodeId);
      fd.append("expectedRevision", String(revision));
      fd.append("file", file);
      await api.uploadAsset(currentProjectId, fd);
      await refreshProject(currentProjectId, true, currentEpisodeId);
      pushToast(
        "success",
        t(
          `已上傳素材「${file.name}」並掛載至畫布`,
          `Uploaded "${file.name}" and added to canvas`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  };

  const handleImportRenoiseMap = async () => {
    setBusy(true);
    try {
      const parsed = JSON.parse(renoiseJsonText) as Record<string, unknown>;
      const res = await api.importRenoiseMap(currentProjectId, parsed, true, currentEpisodeId);
      await refreshProject(currentProjectId, true, currentEpisodeId);
      setRenoiseJsonText("");
      pushToast(
        "success",
        t(
          `成功匯入 ${res.importedCount} 筆 Renoise @material 資產至畫布！`,
          `Imported ${res.importedCount} Renoise @material assets to canvas!`
        )
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushToast(
        "error",
        t(`JSON 解析或匯入失敗：${msg}`, `JSON parse/import failed: ${msg}`)
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-y-12 left-0 z-40 flex w-full sm:w-[430px] flex-col border-r border-stroke bg-surface shadow-2xl pb-[env(safe-area-inset-bottom)]">
      <div className="flex items-center justify-between border-b border-stroke bg-obsidian/70 px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          <Scissors className="h-4 w-4 text-gold" />
          {t("復刻工作室 ＆ 資產匯入", "Replication & Asset Importer")}
        </div>
        <button
          onClick={() => setDrawerOpen(false)}
          className="chamfer-sm p-1 text-zinc-400 hover:bg-panel-high hover:text-ink transition-colors duration-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* 分頁列 */}
      <div className="grid grid-cols-4 border-b border-stroke bg-obsidian text-[11px]">
        {(
          [
            ["analyze", t("1. 拉片", "1. Cut")],
            ["results", `${t("2. 拆解", "2. Shots")}(${analyses.length})`],
            ["assets", `${t("3. 資產", "3. Assets")}(${manifest?.assets.length ?? 0})`],
            ["renoise", t("Renoise 雲端庫", "Renoise Cloud")],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-1 py-2.5 font-medium transition-colors duration-100 truncate ${
              tab === key
                ? "border-b-2 border-gold text-gold bg-gold/10"
                : "text-zinc-400 hover:text-ink"
            }`}
            title={label}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {tab === "analyze" && (
          <>
            <p className="text-zinc-400 leading-relaxed">
              {t(
                "匯入參考影片後，系統會在本機自動偵測切鏡、抽取 1:1 關鍵幀、打包 2x2 拼圖並分離音軌（完全免費不扣 API 額度），只拆結構與節奏，絕不強改劇情順序。",
                "Upload or paste a reference video URL — automatically detects scene cuts, extracts 1:1 keyframes, builds 2×2 contact sheets, and separates audio locally at $0 API cost."
              )}
            </p>

            {/* 參數設定 */}
            <div className="chamfer-card grid grid-cols-2 gap-3 border border-stroke bg-panel p-3">
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">
                  {t("切鏡敏感度 (scene)", "Cut Sensitivity")}
                </span>
                <input
                  value={threshold}
                  onChange={(e) => setThreshold(e.target.value)}
                  className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                  placeholder={t("0.28（暗黑片可降 0.18）", "0.28 (try 0.18 for dark scenes)")}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">
                  {t("最短鏡頭秒數", "Min Shot (s)")}
                </span>
                <input
                  value={minShot}
                  onChange={(e) => setMinShot(e.target.value)}
                  className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                  placeholder="0.8"
                />
              </label>
            </div>

            {/* 1. 上傳本機 MP4 */}
            <div className="chamfer-card border border-stroke bg-panel p-3 space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-ink">
                <Upload className="h-3.5 w-3.5 text-gold" />
                {t("上傳本地影片（.mp4 / .mov）", "Upload Local Video (.mp4 / .mov)")}
              </div>
              <label className="flex cursor-pointer items-center justify-center rounded-sm border border-dashed border-stroke bg-obsidian/80 py-5 text-zinc-400 hover:border-gold hover:text-ink transition-colors duration-100">
                {busy ? (
                  <span className="inline-flex items-center gap-2 text-gold">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {t("正在拆鏡與打包 2x2 拼圖...", "Detecting cuts & building 2x2 sheets...")}
                  </span>
                ) : (
                  <span>{t("點擊選擇本地 .mp4 檔案開始拆解", "Click to select a local .mp4 file")}</span>
                )}
                <input
                  type="file"
                  accept="video/*"
                  disabled={busy}
                  onChange={handleUploadVideo}
                  className="hidden"
                />
              </label>
            </div>

            {/* 2. 影片連結拆解 */}
            <div className="chamfer-card border border-stroke bg-panel p-3 space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-ink">
                <Link2 className="h-3.5 w-3.5 text-gold" />
                {t("貼上公開影片連結", "Paste Public Video URL")}
              </div>
              <input
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://..."
                className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
              />
              <button
                disabled={busy || !sourceUrl.trim()}
                onClick={() => handleAnalyzeUrlOrPath("url")}
                className="chamfer-sm w-full bg-gold py-2 font-semibold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors duration-100"
              >
                {busy ? t("處理中...", "Processing...") : t("下載並自動影片拆解", "Download & Start Breakdown")}
              </button>
            </div>

            {/* 3. 主機已授權本機路徑 */}
            <div className="chamfer-card border border-stroke bg-panel p-3 space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-ink">
                <FolderOpen className="h-3.5 w-3.5 text-zinc-300" />
                {t("匯入主機已授權資料夾影片", "Import from Authorized Host Folder")}
              </div>
              <input
                value={localPath}
                onChange={(e) => setLocalPath(e.target.value)}
                placeholder="/path/to/reference-video.mp4"
                className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-2 font-mono-tech text-base sm:text-[11px] text-ink focus:border-gold focus:outline-none"
              />
              <button
                disabled={busy || !localPath.trim()}
                onClick={() => handleAnalyzeUrlOrPath("path")}
                className="chamfer-sm w-full border border-stroke bg-panel-high py-2 font-medium text-ink hover:border-gold-border hover:text-gold disabled:opacity-40 transition-colors duration-100"
              >
                {t("拆解主機本機影片", "Analyze Local Host Video")}
              </button>
            </div>
          </>
        )}

        {tab === "results" && (
          <>
            {analyses.length === 0 ? (
              <div className="chamfer-card border border-dashed border-stroke py-12 text-center text-zinc-500">
                {t(
                  "尚無拆解紀錄，請先切至「1. 拉片拆鏡」匯入參考影片。",
                  'No breakdowns yet. Switch to "1. Cut" to import a reference video.'
                )}
              </div>
            ) : (
              <>
                <select
                  value={activeAnalysis?.analysisId || ""}
                  onChange={(e) => setSelectedAnalysisId(e.target.value)}
                  className="w-full rounded-sm border border-stroke bg-panel px-2.5 py-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                >
                  {analyses.map((a) => (
                    <option key={a.analysisId} value={a.analysisId}>
                      {t(
                        `${a.sourceFileName}（${a.shots.length} 鏡｜${a.meta.durationSec}s｜${a.meta.aspectRatio}）`,
                        `${a.sourceFileName} (${a.shots.length} shots | ${a.meta.durationSec}s | ${a.meta.aspectRatio})`
                      )}
                    </option>
                  ))}
                </select>

                {activeAnalysis && (
                  <div className="space-y-3">
                    {/* 一鍵轉畫布控制卡 */}
                    <div className="chamfer-card border border-gold-border bg-gold/10 p-3 space-y-2.5">
                      <div className="flex items-center justify-between font-mono-tech text-zinc-200">
                        <span>
                          {activeAnalysis.meta.width}×{activeAnalysis.meta.height} · {activeAnalysis.meta.fps}fps · {activeAnalysis.meta.aspectRatio}
                        </span>
                        <span className="font-bold text-gold">
                          {activeAnalysis.shots.length}{" "}
                          {t("鏡", activeAnalysis.shots.length === 1 ? "shot" : "shots")}
                        </span>
                      </div>

                      <div className="flex items-center gap-4 text-[11px] text-zinc-200">
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={includeImg}
                            onChange={(e) => setIncludeImg(e.target.checked)}
                            className="accent-gold"
                          />
                          {t("含生圖節點", "Include image nodes")}
                        </label>
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={includeVid}
                            onChange={(e) => setIncludeVid(e.target.checked)}
                            className="accent-gold"
                          />
                          {t("含影片生成＋版本櫃", "Include video + take rack")}
                        </label>
                      </div>

                      {includeVid && videoPresets.length > 0 && (
                        <label className="block space-y-1">
                          <span className="text-[10px] text-zinc-400">
                            {t(
                              "展開後的預設影片引擎（預設 HappyWan 主力）",
                              "Default video engine for created nodes (HappyWan default)"
                            )}
                          </span>
                          <select
                            value={videoPresetId}
                            onChange={(e) => setVideoPresetId(e.target.value)}
                            className="w-full rounded-sm border border-stroke bg-obsidian px-2 py-1.5 text-base sm:text-[11px] text-ink focus:border-gold focus:outline-none"
                          >
                            {videoPresets.map((p) => (
                              <option key={p.id} value={p.id}>
                                {getPresetDisplayName(p, isEn)}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      <button
                        disabled={busy}
                        onClick={handleBuildCanvas}
                        className="chamfer-sm flex w-full items-center justify-center gap-1.5 bg-gold py-2 font-semibold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors duration-100"
                      >
                        <Wand2 className="h-3.5 w-3.5" />
                        {t("一鍵轉成無限畫布節點鏈", "Build Canvas Node Chain")}
                      </button>
                    </div>

                    {/* 音軌分離試聽 */}
                    {activeAnalysis.audioTrackUrl && (
                      <div className="chamfer-card border border-stroke bg-panel p-2.5 space-y-1.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-zinc-200">
                          <Music className="h-3.5 w-3.5 text-gold" />
                          {t("分離音軌 (audio.wav)", "Separated Audio (audio.wav)")}
                        </div>
                        <audio src={activeAnalysis.audioTrackUrl} controls className="w-full h-8" />
                      </div>
                    )}

                    {/* 2x2 拼圖預覽 */}
                    {activeAnalysis.contactSheets.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 font-semibold text-ink">
                          <Grid2x2 className="h-3.5 w-3.5 text-gold" />
                          {t(
                            "2x2 拼圖（給 Agent 低 Token 驗鏡）",
                            "2x2 Contact Sheets (Low-Token Review)"
                          )}
                        </div>
                        {activeAnalysis.contactSheets.map((g) => (
                          <div key={g.index} className="space-y-1">
                            <div className="flex items-center justify-between text-[10px] text-zinc-400">
                              <span className="font-mono-tech">
                                {t(
                                  `Grid #${g.index}（Shots ${g.shotIndices.join(", ")}）`,
                                  `Grid #${g.index} (Shots ${g.shotIndices.join(", ")})`
                                )}
                              </span>
                              <span className="text-gold">{t("點擊全螢幕放大", "Click to zoom")}</span>
                            </div>
                            <img
                              src={g.httpUrl}
                              alt={`Grid ${g.index}`}
                              onClick={() =>
                                useIdeaStore.getState().openLightbox({
                                  url: g.httpUrl,
                                  title: t(
                                    `${activeAnalysis.sourceFileName} · 2x2 拼圖 #${g.index}`,
                                    `${activeAnalysis.sourceFileName} · 2x2 Grid #${g.index}`
                                  ),
                                  subtitle: `Shots ${g.shotIndices.join(", ")}`,
                                })
                              }
                              className="w-full cursor-zoom-in rounded-sm border border-stroke transition-colors duration-100 hover:border-gold"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* 逐鏡清單 */}
                    <div className="space-y-2">
                      <div className="font-semibold text-ink">
                        {t("分鏡時間軸明細", "Shot Timeline Breakdown")}
                      </div>
                      {activeAnalysis.shots.map((shot) => (
                        <div
                          key={shot.shotIndex}
                          className="chamfer-sm flex gap-2.5 border border-stroke bg-panel p-2 hover:border-gold-border transition-colors duration-100"
                        >
                          <img
                            src={shot.keyframeMidUrl || shot.keyframeStartUrl}
                            alt={`Shot ${shot.shotIndex}`}
                            onClick={() =>
                              useIdeaStore.getState().openLightbox({
                                url: shot.keyframeMidUrl || shot.keyframeStartUrl,
                                title: `${activeAnalysis.sourceFileName} · Shot ${shot.shotIndex}`,
                                subtitle: `${shot.startSec}s–${shot.endSec}s (${shot.durationSec}s)`,
                              })
                            }
                            className="h-14 w-24 shrink-0 cursor-zoom-in rounded-sm border border-stroke object-cover bg-black hover:border-gold"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center justify-between">
                              <span className="font-mono-tech font-semibold text-ink">
                                Shot {shot.shotIndex}
                              </span>
                              <span className="font-mono-tech text-[10px] text-zinc-400">
                                {shot.startSec}s–{shot.endSec}s ({shot.durationSec}s)
                              </span>
                            </div>
                            <div className="text-[10px] text-gold">
                              {shot.structureTags.pacing}
                            </div>
                            <div className="truncate text-[10px] text-zinc-400">
                              {shot.structureTags.causalRole}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {tab === "assets" && (
          <div className="space-y-4">
            <div className="chamfer-card border border-stroke bg-panel p-3 space-y-2">
              <div className="font-semibold text-ink">
                {t("上傳角色／場景／道具參考圖", "Upload Character / Scene / Prop Reference")}
              </div>
              <label className="flex cursor-pointer items-center justify-center rounded-sm border border-dashed border-stroke bg-obsidian/80 py-4 text-zinc-400 hover:border-gold hover:text-ink transition-colors duration-100">
                <span>
                  {t(
                    "選擇圖片上傳至 02_人設與場景資產 並加到畫布",
                    "Choose a file to save to 02_assets & add to canvas"
                  )}
                </span>
                <input
                  type="file"
                  accept="image/*,video/*,audio/*"
                  disabled={busy}
                  onChange={handleUploadAsset}
                  className="hidden"
                />
              </label>
            </div>

            <div className="chamfer-card border border-gold-border/70 bg-panel p-3 space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-gold">
                <FileJson className="h-3.5 w-3.5" />
                {t(
                  "一鍵匯入 Renoise_素材ID對照表.json",
                  "Import Renoise Material ID Map (.json)"
                )}
              </div>
              <p className="text-[11px] text-zinc-400">
                {t(
                  "支援匯入 JSON 素材 ID 對照表，自動批次掛載 C/E/P/S/A 與 ",
                  "Batch-import a JSON material ID map to mount C/E/P/S/A and "
                )}
                <code className="font-mono-tech text-gold">@material:&lt;ID&gt;</code>
                {t(" 資產卡。", " asset cards.")}
              </p>
              <textarea
                rows={5}
                value={renoiseJsonText}
                onChange={(e) => setRenoiseJsonText(e.target.value)}
                placeholder='{ "characters": { "C01_Hero": "material:100001" }, ... }'
                className="w-full rounded-sm border border-stroke bg-obsidian p-2 font-mono-tech text-base sm:text-[11px] text-ink focus:border-gold focus:outline-none"
              />
              <button
                disabled={busy || !renoiseJsonText.trim()}
                onClick={handleImportRenoiseMap}
                className="chamfer-sm w-full bg-gold py-2 font-semibold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors duration-100"
              >
                {t("匯入對照表至畫布", "Import Map to Canvas")}
              </button>
            </div>

            {manifest && manifest.assets.length > 0 && (
              <div className="space-y-1.5">
                <div className="font-semibold text-ink">
                  {t("已註冊資產", "Registered Assets")} (
                  <span className="font-mono-tech text-gold">{manifest.assets.length}</span>)
                </div>
                {manifest.assets.map((a) => (
                  <div
                    key={a.assetId}
                    className="chamfer-sm flex items-center justify-between border border-stroke bg-panel px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-ink">{a.label}</div>
                      <div className="text-[10px] text-zinc-400 font-mono-tech">
                        {a.assetRole}{" "}
                        {a.externalRefs?.renoiseMaterialId ? (
                          <span className="text-gold">· @{a.externalRefs.renoiseMaterialId}</span>
                        ) : (
                          ""
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "renoise" && <RenoiseMediaBrowser />}
      </div>
    </div>
  );
}
