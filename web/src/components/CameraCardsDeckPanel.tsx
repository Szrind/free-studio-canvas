import React from "react";
import {
  ChevronDown,
  ChevronUp,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  Layers,
  Video,
  X,
} from "lucide-react";
import type { CanvasNode } from "@studio/shared";
import { formatFocalLengthHint, pickUiText, useI18n } from "../i18n";
import { useStudioStore } from "../store";
import { CameraMotionPreview } from "./CameraMotionPreview";

type CameraNode = Extract<CanvasNode, { type: "camera_motion" }>;
type PromptNodeType = Extract<CanvasNode, { type: "prompt" }>;

interface CameraDeckGroup {
  key: string;
  promptNode: PromptNodeType | null;
  cards: CameraNode[];
  pendingCount: number;
}

/**
 * 06·CAM 運鏡折疊卡表（預設摺疊不佔畫布空間；點擊展開查看 60fps 動態示意、一鍵跳轉修改與標注待改提示詞）
 */
export function CameraCardsDeckPanel() {
  const { t, isEn } = useI18n();
  const {
    nodes,
    edges,
    styleLibrary,
    selectedNodeId,
    setSelectedNodeId,
    showCameraCardsOnCanvas,
    toggleShowCameraCardsOnCanvas,
    cameraDeckOpen,
    cameraDeckPromptId,
    cameraDeckPendingOnly,
    openCameraDeck,
    closeCameraDeck,
    setCameraDeckFilter,
  } = useStudioStore();

  const [expandedPreviewId, setExpandedPreviewId] = React.useState<string | null>(null);
  const pendingCycleIdxRef = React.useRef(0);

  const cameraStyles = styleLibrary?.cameraStyles ?? [];
  const camStyleMap = React.useMemo(
    () => new Map(cameraStyles.map((c) => [c.id, c])),
    [cameraStyles]
  );

  const allCameraNodes = React.useMemo(
    () =>
      nodes.filter(
        (n): n is CameraNode => n.type === "camera_motion"
      ),
    [nodes]
  );

  const pendingCameraNodes = React.useMemo(
    () => allCameraNodes.filter((n) => Boolean(n.data.pendingPromptSync)),
    [allCameraNodes]
  );

  const groups = React.useMemo<CameraDeckGroup[]>(() => {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const grouped = new Map<
      string,
      { promptNode: PromptNodeType | null; items: Array<{ order: number; node: CameraNode }> }
    >();
    const assignedCamIds = new Set<string>();

    // 依 camera_ref 連線把 06·CAM 歸屬到所屬 02·PRM 提示詞卡
    for (const edge of edges) {
      const src = nodeMap.get(edge.source);
      const tgt = nodeMap.get(edge.target);
      if (src?.type !== "camera_motion") continue;
      if (tgt?.type !== "prompt" && edge.targetHandle !== "camera_ref") continue;
      const promptNode = tgt?.type === "prompt" ? tgt : null;
      const key = promptNode ? promptNode.id : "__standalone__";
      let bucket = grouped.get(key);
      if (!bucket) {
        bucket = { promptNode, items: [] };
        grouped.set(key, bucket);
      }
      if (!bucket.items.some((x) => x.node.id === src.id)) {
        bucket.items.push({ order: edge.data?.order ?? 999, node: src });
      }
      assignedCamIds.add(src.id);
    }

    // 獨立未連線的 06·CAM 運鏡卡
    const unlinked = allCameraNodes.filter((n) => !assignedCamIds.has(n.id));
    if (unlinked.length > 0) {
      let bucket = grouped.get("__standalone__");
      if (!bucket) {
        bucket = { promptNode: null, items: [] };
        grouped.set("__standalone__", bucket);
      }
      unlinked.forEach((n, idx) => {
        if (!bucket!.items.some((x) => x.node.id === n.id)) {
          bucket!.items.push({ order: 1000 + idx, node: n });
        }
      });
    }

    return Array.from(grouped.entries()).map(([key, bucket]) => {
      const sorted = bucket.items
        .sort((a, b) => a.order - b.order)
        .map((x) => x.node);
      return {
        key,
        promptNode: bucket.promptNode,
        cards: sorted,
        pendingCount: sorted.filter((c) => Boolean(c.data.pendingPromptSync)).length,
      };
    });
  }, [nodes, edges, allCameraNodes]);

  // 若目前篩選的 promptId 已從畫布消失，自動回退至全部
  React.useEffect(() => {
    if (
      cameraDeckPromptId &&
      !groups.some((g) => g.key === cameraDeckPromptId)
    ) {
      setCameraDeckFilter({ promptId: null });
    }
  }, [cameraDeckPromptId, groups, setCameraDeckFilter]);

  if (allCameraNodes.length === 0 && pendingCameraNodes.length === 0) {
    return null;
  }

  const visibleGroups = groups
    .filter((g) => !cameraDeckPromptId || g.key === cameraDeckPromptId)
    .map((g) => ({
      ...g,
      cards: cameraDeckPendingOnly
        ? g.cards.filter((c) => Boolean(c.data.pendingPromptSync))
        : g.cards,
    }))
    .filter((g) => g.cards.length > 0);

  const handleOpenPending = () => {
    if (pendingCameraNodes.length === 0) return;
    openCameraDeck({ promptId: null, pendingOnly: true });
    const idx = pendingCycleIdxRef.current % pendingCameraNodes.length;
    pendingCycleIdxRef.current = (idx + 1) % pendingCameraNodes.length;
    const target = pendingCameraNodes[idx];
    setSelectedNodeId(target.id);
    setExpandedPreviewId(target.id);
  };

  return (
    <div className="pointer-events-auto absolute top-3 left-3 z-20 flex flex-col items-start gap-1.5 max-w-[calc(100vw-24px)]">
      {/* 頂部精簡摺疊膠囊列 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() =>
            cameraDeckOpen
              ? closeCameraDeck()
              : openCameraDeck({ promptId: null, pendingOnly: false })
          }
          title={
            cameraDeckOpen
              ? t("收合運鏡折疊卡表", "Collapse Camera Card Table")
              : t(
                  "打開運鏡折疊卡表查看與修改各鏡運鏡（不佔畫布空間）",
                  "Open collapsible Camera Card Table to inspect or edit shots"
                )
          }
          className={`inline-flex items-center gap-1.5 chamfer-sm border px-2.5 py-1.5 text-[11px] font-semibold shadow-lg backdrop-blur transition-colors ${
            cameraDeckOpen
              ? "border-gold bg-gold text-obsidian"
              : "border-gold-border/80 bg-surface/90 text-gold-light hover:bg-gold hover:text-obsidian"
          }`}
        >
          <Video className="h-3.5 w-3.5 shrink-0" />
          <span>
            {t(
              `運鏡折疊卡表 (${allCameraNodes.length})`,
              `Cam Card Table (${allCameraNodes.length})`
            )}
          </span>
          {cameraDeckOpen ? (
            <ChevronUp className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          )}
        </button>

        {pendingCameraNodes.length > 0 && (
          <button
            type="button"
            onClick={handleOpenPending}
            title={t(
              "展開卡表並定位已標注「待改提示詞」的運鏡卡",
              "Open table filtered to camera cards flagged for prompt sync"
            )}
            className="inline-flex items-center gap-1 chamfer-sm border border-amber-400/80 bg-amber-500/20 px-2.5 py-1.5 text-[11px] font-bold text-amber-200 shadow-lg backdrop-blur hover:bg-amber-400 hover:text-obsidian transition-colors"
          >
            <span>
              {t(
                `待修運鏡 (${pendingCameraNodes.length})`,
                `Pending Cam (${pendingCameraNodes.length})`
              )}
            </span>
          </button>
        )}

        {showCameraCardsOnCanvas && (
          <button
            type="button"
            onClick={toggleShowCameraCardsOnCanvas}
            title={t(
              "將畫布上的 06·CAM 節點收回折疊卡表（不刪除資料）",
              "Fold 06·CAM nodes back off the canvas (non-destructive)"
            )}
            className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-surface/90 px-2 py-1.5 text-[11px] font-medium text-zinc-300 shadow-lg backdrop-blur hover:border-gold-border hover:text-gold transition-colors"
          >
            <EyeOff className="h-3.5 w-3.5 shrink-0" />
            <span>{t("畫布收回", "Fold Canvas")}</span>
          </button>
        )}
      </div>

      {/* 展開後的 06·CAM 折疊卡表抽屜 */}
      {cameraDeckOpen && (
        <div className="chamfer-card flex w-[min(430px,calc(100vw-24px))] max-h-[calc(100dvh-150px)] flex-col border border-gold-border/80 bg-surface/95 shadow-2xl backdrop-blur">
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-stroke bg-obsidian/80 px-3 py-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-mono-tech rounded-sm bg-gold px-1.5 py-0.5 text-[9px] font-bold text-obsidian shrink-0">
                06·CAM
              </span>
              <span className="text-xs font-bold text-ink truncate">
                {t("運鏡折疊卡表", "Camera Card Table")}
              </span>
              <span className="font-mono-tech text-[10px] text-gold shrink-0">
                ({allCameraNodes.length})
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={toggleShowCameraCardsOnCanvas}
                title={
                  showCameraCardsOnCanvas
                    ? t("收回畫布上的運鏡卡片，僅在卡表檢視", "Hide 06·CAM nodes from canvas (keep in table)")
                    : t("臨時將所有運鏡卡片展開到畫布上", "Temporarily show all 06·CAM nodes on canvas")
                }
                className={`inline-flex items-center gap-1 chamfer-sm border px-2 py-1 text-[10px] font-semibold transition-colors ${
                  showCameraCardsOnCanvas
                    ? "border-gold bg-gold/20 text-gold-light"
                    : "border-stroke bg-panel text-zinc-300 hover:border-gold-border hover:text-gold"
                }`}
              >
                {showCameraCardsOnCanvas ? (
                  <>
                    <EyeOff className="h-3 w-3" />
                    <span>{t("畫布摺疊", "Fold Canvas")}</span>
                  </>
                ) : (
                  <>
                    <Layers className="h-3 w-3" />
                    <span>{t("展開到畫布", "On Canvas")}</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={closeCameraDeck}
                title={t("收合卡表", "Close table")}
                aria-label={t("收合卡表", "Close table")}
                className="chamfer-sm p-1 text-zinc-400 hover:bg-panel-high hover:text-ink transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Filter Strip */}
          {(groups.length > 1 || pendingCameraNodes.length > 0) && (
            <div className="flex flex-wrap items-center gap-1 border-b border-stroke/80 bg-obsidian/50 px-2.5 py-1.5">
              <button
                type="button"
                onClick={() => setCameraDeckFilter({ promptId: null, pendingOnly: false })}
                className={`chamfer-sm border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                  !cameraDeckPromptId && !cameraDeckPendingOnly
                    ? "border-gold bg-gold text-obsidian"
                    : "border-stroke bg-panel text-zinc-300 hover:border-gold-border hover:text-gold"
                }`}
              >
                {t(`全部 (${allCameraNodes.length})`, `All (${allCameraNodes.length})`)}
              </button>

              {groups.length > 1 &&
                groups.map((g) => {
                  const active = cameraDeckPromptId === g.key;
                  const label = g.promptNode
                    ? g.promptNode.data.label || t("未命名提示詞", "Untitled Prompt")
                    : t("獨立運鏡卡", "Standalone");
                  return (
                    <button
                      key={g.key}
                      type="button"
                      onClick={() =>
                        setCameraDeckFilter({
                          promptId: active ? null : g.key,
                          pendingOnly: false,
                        })
                      }
                      className={`max-w-[160px] truncate chamfer-sm border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                        active
                          ? "border-gold bg-gold text-obsidian font-semibold"
                          : "border-stroke bg-panel text-zinc-300 hover:border-gold-border hover:text-gold"
                      }`}
                      title={label}
                    >
                      {label} ({g.cards.length})
                    </button>
                  );
                })}

              {pendingCameraNodes.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setCameraDeckFilter({ pendingOnly: !cameraDeckPendingOnly })
                  }
                  className={`chamfer-sm border px-2 py-0.5 text-[10px] font-bold transition-colors ${
                    cameraDeckPendingOnly
                      ? "border-amber-400 bg-amber-400 text-obsidian"
                      : "border-amber-400/70 bg-amber-500/15 text-amber-200 hover:bg-amber-400 hover:text-obsidian"
                  }`}
                >
                  {t(
                    `待修 (${pendingCameraNodes.length})`,
                    `Pending (${pendingCameraNodes.length})`
                  )}
                </button>
              )}
            </div>
          )}

          {/* Scrollable Card Table Body */}
          <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
            {visibleGroups.length === 0 ? (
              <div className="rounded-sm border border-dashed border-stroke py-6 text-center text-xs text-zinc-400">
                {t("此篩選條件下無運鏡卡片", "No camera cards match this filter")}
              </div>
            ) : (
              visibleGroups.map((group) => {
                const groupLabel = group.promptNode
                  ? group.promptNode.data.label || t("未命名提示詞", "Untitled Prompt")
                  : t("獨立運鏡卡（未連提示詞）", "Standalone Cards (Unlinked)");
                return (
                  <div key={group.key} className="space-y-1.5">
                    {/* Prompt 分組標頭 */}
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      {group.promptNode ? (
                        <button
                          type="button"
                          onClick={() => setSelectedNodeId(group.promptNode!.id)}
                          title={t("點擊選取所屬提示詞節點", "Select parent Prompt node")}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-gold hover:text-gold-light min-w-0"
                        >
                          <FileText className="h-3 w-3 shrink-0" />
                          <span className="truncate">{groupLabel}</span>
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-zinc-400 min-w-0 truncate">
                          <Video className="h-3 w-3 shrink-0" />
                          <span className="truncate">{groupLabel}</span>
                        </span>
                      )}
                      <span className="font-mono-tech text-[10px] text-zinc-400 shrink-0">
                        {t(`${group.cards.length} 鏡`, `${group.cards.length} shots`)}
                      </span>
                    </div>

                    {/* 精簡運鏡卡列 */}
                    <div className="space-y-1">
                      {group.cards.map((cam) => {
                        const preset = camStyleMap.get(cam.data.cameraStyleId);
                        const styleName = pickUiText(
                          isEn,
                          preset?.name || cam.data.cameraStyleId,
                          preset?.enName
                        );
                        const focal = formatFocalLengthHint(
                          cam.data.focalLengthHint || preset?.focalLengthHint,
                          isEn
                        );
                        const isPending = Boolean(cam.data.pendingPromptSync);
                        const isSelected = selectedNodeId === cam.id;
                        const isPreviewOpen = expandedPreviewId === cam.id;
                        const feelingText = isEn
                          ? cam.data.feelingEffect &&
                            cam.data.feelingEffect !== preset?.feelingEffect
                            ? cam.data.feelingEffect
                            : preset?.feelingEffectEn ||
                              cam.data.feelingEffect ||
                              preset?.feelingEffect
                          : cam.data.feelingEffect || preset?.feelingEffect;
                        const moveSummary = isEn
                          ? cam.data.cameraMoveSummary &&
                            cam.data.cameraMoveSummary !== preset?.physicalMovePrompt
                            ? cam.data.cameraMoveSummary
                            : preset?.enMovePrompt ||
                              cam.data.cameraMoveSummary ||
                              preset?.physicalMovePrompt
                          : cam.data.cameraMoveSummary || preset?.physicalMovePrompt;

                        return (
                          <div
                            key={cam.id}
                            className={`chamfer-sm border transition-colors ${
                              isSelected
                                ? "border-gold bg-gold/10"
                                : isPending
                                ? "border-amber-400/70 bg-amber-500/5"
                                : "border-stroke bg-panel/90 hover:border-gold-border/80"
                            }`}
                          >
                            <div
                              role="button"
                              tabIndex={0}
                              onClick={() => setSelectedNodeId(cam.id)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setSelectedNodeId(cam.id);
                                }
                              }}
                              className="flex items-center justify-between gap-2 px-2 py-1.5 cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                <span className="font-mono-tech rounded-sm bg-obsidian border border-gold-border/60 px-1.5 py-0.5 text-[10px] font-bold text-gold shrink-0">
                                  {cam.data.shotNumber || "SH"}
                                </span>
                                {cam.data.timeRangeLabel && (
                                  <span className="font-mono-tech text-[10px] text-zinc-400 shrink-0">
                                    {cam.data.timeRangeLabel}
                                  </span>
                                )}
                                <span className="text-[11px] font-semibold text-ink truncate">
                                  {styleName}
                                </span>
                                {focal && (
                                  <span className="hidden sm:inline font-mono-tech text-[9.5px] text-gold-light shrink-0">
                                    {focal}
                                  </span>
                                )}
                                {isPending && (
                                  <span className="rounded-sm bg-amber-500/20 border border-amber-400/70 px-1 py-0.5 text-[9px] font-bold text-amber-200 shrink-0">
                                    {t("待修", "Pending")}
                                  </span>
                                )}
                                {!isPending && cam.data.autoMatched && (
                                  <span className="rounded-sm bg-obsidian border border-stroke px-1 py-0.5 font-mono-tech text-[9px] text-zinc-400 shrink-0">
                                    {t("自動", "Auto")}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExpandedPreviewId(isPreviewOpen ? null : cam.id);
                                  }}
                                  title={
                                    isPreviewOpen
                                      ? t("收合動態示意", "Hide motion preview")
                                      : t("預覽 60fps 運鏡動態示意", "Preview 60fps camera motion")
                                  }
                                  className={`chamfer-sm border p-1 transition-colors ${
                                    isPreviewOpen
                                      ? "border-gold bg-gold text-obsidian"
                                      : "border-stroke bg-obsidian text-zinc-300 hover:border-gold-border hover:text-gold"
                                  }`}
                                >
                                  <Eye className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedNodeId(cam.id);
                                  }}
                                  title={t("在右側檢視器修改此鏡運鏡", "Edit this shot's camera in Inspector")}
                                  className={`chamfer-sm inline-flex items-center gap-0.5 border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                    isSelected
                                      ? "border-gold bg-gold text-obsidian"
                                      : "border-gold-border/70 bg-obsidian text-gold hover:bg-gold hover:text-obsidian"
                                  }`}
                                >
                                  <Edit3 className="h-2.5 w-2.5" />
                                  <span>{t("修改", "Edit")}</span>
                                </button>
                              </div>
                            </div>

                            {isPreviewOpen && (
                              <div className="border-t border-stroke/70 bg-obsidian/70 p-2 space-y-1.5">
                                <CameraMotionPreview
                                  motionType={cam.data.cameraStyleId}
                                  active
                                  compact
                                />
                                {feelingText && (
                                  <div className="text-[10px] font-semibold text-gold-light">
                                    {t("體感：", "Feel: ")}
                                    {feelingText}
                                  </div>
                                )}
                                {moveSummary && (
                                  <div className="text-[10px] text-zinc-300 leading-relaxed line-clamp-3">
                                    {moveSummary}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer hint */}
          <div className="border-t border-stroke bg-obsidian/70 px-3 py-1.5 text-[10px] text-zinc-400">
            {t(
              "預設收於折疊卡表以保持畫布整潔；點任意一鏡即可於右側更換 32 種運鏡或標注待修。",
              "Folded off-canvas by default to keep your workspace clean. Click any shot to edit among 32 motions or flag for sync."
            )}
          </div>
        </div>
      )}
    </div>
  );
}
