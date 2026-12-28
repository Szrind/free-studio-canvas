import React from "react";
import { Video, ChevronDown, ChevronUp } from "lucide-react";
import type { CanvasNode } from "@studio/shared";
import { formatFocalLengthHint, pickUiText, useI18n } from "../i18n";
import { useStudioStore } from "../store";
import { CameraMotionPreview } from "./CameraMotionPreview";

interface ApprovalCameraStripProps {
  nodeId: string;
}

/**
 * 核准扣費前「零費用分鏡運鏡基準卡」一覽條：
 * 沿畫布連線找出 video_gen ← prompt ← camera_motion，讓無實拍經驗者也能點開看 60fps 動態示意再核准扣費
 */
export function ApprovalCameraStrip({ nodeId }: ApprovalCameraStripProps) {
  const { t, isEn } = useI18n();
  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);
  const cameraStyles = useStudioStore((s) => s.styleLibrary?.cameraStyles);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);

  React.useEffect(() => {
    setExpandedId(null);
  }, [nodeId]);

  const cameraCards = React.useMemo(() => {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const promptIds = new Set<string>();
    for (const e of edges) {
      if (e.target !== nodeId) continue;
      const src = nodeMap.get(e.source);
      if (src?.type === "prompt" || e.targetHandle === "prompt") {
        promptIds.add(e.source);
      }
    }
    if (promptIds.size === 0) return [];

    const matched: Array<{
      order: number;
      node: Extract<CanvasNode, { type: "camera_motion" }>;
    }> = [];
    const seen = new Set<string>();
    for (const e of edges) {
      if (!promptIds.has(e.target)) continue;
      const src = nodeMap.get(e.source);
      if (src?.type === "camera_motion" && !seen.has(src.id)) {
        seen.add(src.id);
        matched.push({ order: e.data?.order ?? 999, node: src });
      }
    }
    return matched.sort((a, b) => a.order - b.order).map((x) => x.node);
  }, [nodes, edges, nodeId]);

  if (cameraCards.length === 0) return null;

  const activeNode = expandedId
    ? cameraCards.find((n) => n.id === expandedId) ?? null
    : null;
  const activePreset = activeNode
    ? cameraStyles?.find((c) => c.id === activeNode.data.cameraStyleId)
    : undefined;

  return (
    <div className="space-y-1.5 border border-gold-border/50 bg-obsidian/70 p-2">
      <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400">
        <span className="inline-flex items-center gap-1 font-semibold text-gold-light">
          <Video className="h-3 w-3 text-gold shrink-0" />
          {t(
            `本段運鏡基準卡（${cameraCards.length} 鏡・點膠囊看動態示意）`,
            `Camera Guide (${cameraCards.length} shots · tap to preview)`
          )}
        </span>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {cameraCards.map((camNode) => {
          const preset = cameraStyles?.find((c) => c.id === camNode.data.cameraStyleId);
          const styleName = pickUiText(
            isEn,
            preset?.name || camNode.data.cameraStyleId,
            preset?.enName
          );
          const isOpen = expandedId === camNode.id;
          return (
            <button
              key={camNode.id}
              type="button"
              onClick={() => setExpandedId(isOpen ? null : camNode.id)}
              className={`shrink-0 inline-flex items-center gap-1 chamfer-sm border px-2 py-1 text-[10px] font-medium transition-colors ${
                isOpen
                  ? "border-gold bg-gold text-obsidian font-bold"
                  : "border-gold-border/70 bg-panel text-zinc-200 hover:border-gold hover:text-gold"
              }`}
            >
              <span className="font-mono-tech font-bold">
                {camNode.data.shotNumber || "SH"}
              </span>
              {camNode.data.timeRangeLabel && (
                <span className="font-mono-tech opacity-80">
                  {camNode.data.timeRangeLabel}
                </span>
              )}
              <span>{styleName}</span>
              {isOpen ? (
                <ChevronUp className="h-3 w-3 shrink-0" />
              ) : (
                <ChevronDown className="h-3 w-3 shrink-0" />
              )}
            </button>
          );
        })}
      </div>

      {activeNode && (() => {
        const feelingText = isEn
          ? activeNode.data.feelingEffect &&
            activeNode.data.feelingEffect !== activePreset?.feelingEffect
            ? activeNode.data.feelingEffect
            : activePreset?.feelingEffectEn ||
              activeNode.data.feelingEffect ||
              activePreset?.feelingEffect
          : activeNode.data.feelingEffect || activePreset?.feelingEffect;
        const moveSummary = isEn
          ? activeNode.data.cameraMoveSummary &&
            activeNode.data.cameraMoveSummary !== activePreset?.physicalMovePrompt
            ? activeNode.data.cameraMoveSummary
            : activePreset?.enMovePrompt ||
              activeNode.data.cameraMoveSummary ||
              activePreset?.physicalMovePrompt
          : activeNode.data.cameraMoveSummary || activePreset?.physicalMovePrompt;
        return (
        <div className="grid grid-cols-1 sm:grid-cols-[190px_minmax(0,1fr)] gap-2 pt-1 border-t border-stroke/80 items-center">
          <CameraMotionPreview
            motionType={activeNode.data.cameraStyleId}
            active
            compact
          />
          <div className="space-y-1 text-[11px] min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono-tech font-bold text-gold">
                {activeNode.data.shotNumber || "SH"}
              </span>
              <span className="font-bold text-ink">
                {pickUiText(
                  isEn,
                  activePreset?.name || activeNode.data.cameraStyleId,
                  activePreset?.enName
                )}
              </span>
              {(activeNode.data.focalLengthHint || activePreset?.focalLengthHint) && (
                <span className="font-mono-tech text-[10px] text-gold-light">
                  {formatFocalLengthHint(
                    activeNode.data.focalLengthHint || activePreset?.focalLengthHint,
                    isEn
                  )}
                </span>
              )}
            </div>
            {feelingText && (
              <div className="text-[10px] font-semibold text-gold-light">
                {t("體感：", "Feel: ")}
                {feelingText}
              </div>
            )}
            <div className="text-[10px] leading-relaxed text-zinc-300">
              {moveSummary}
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
}
