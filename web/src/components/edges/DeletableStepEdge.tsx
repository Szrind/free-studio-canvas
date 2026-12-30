import React from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import { X } from "lucide-react";

export interface DeletableStepEdgeData extends Record<string, unknown> {
  label?: string;
  isOutput?: boolean;
  isCamRef?: boolean;
  readOnly?: boolean;
  isLight?: boolean;
  deleteLabel?: string;
  onDelete?: (edgeId: string) => void;
  onSelect?: (edgeId: string, multi: boolean) => void;
}

export type DeletableStepEdgeType = Edge<
  DeletableStepEdgeData,
  "deletableStep"
>;

const HOVER_LEAVE_DELAY_MS = 120;

function DeletableStepEdgeInner({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  markerStart,
  selected,
  data,
}: EdgeProps<DeletableStepEdgeType>) {
  const [hovered, setHovered] = React.useState(false);
  const leaveTimerRef = React.useRef<number | null>(null);

  const readOnly = Boolean(data?.readOnly);
  const isLight = Boolean(data?.isLight);
  const isOutput = Boolean(data?.isOutput);
  const isCamRef = Boolean(data?.isCamRef);
  const labelText = typeof data?.label === "string" ? data.label : "";
  const deleteLabel = data?.deleteLabel || "刪除連線";

  const clearLeaveTimer = React.useCallback(() => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    if (readOnly) {
      clearLeaveTimer();
      setHovered(false);
    }
  }, [readOnly, clearLeaveTimer]);

  React.useEffect(() => clearLeaveTimer, [clearLeaveTimer]);

  const handleMouseEnter = React.useCallback(() => {
    if (readOnly) return;
    clearLeaveTimer();
    setHovered(true);
  }, [readOnly, clearLeaveTimer]);

  const handleMouseLeave = React.useCallback(() => {
    clearLeaveTimer();
    leaveTimerRef.current = window.setTimeout(() => {
      setHovered(false);
      leaveTimerRef.current = null;
    }, HOVER_LEAVE_DELAY_MS);
  }, [clearLeaveTimer]);

  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 0,
  });

  const baseStrokeWidth =
    typeof style?.strokeWidth === "number"
      ? style.strokeWidth
      : isOutput
        ? 2.2
        : isCamRef
          ? 1.5
          : 1.75;

  const activeHighlightStroke = isLight ? "#A07A2E" : "#CCB074";
  const isHighlighted = Boolean(selected) || (hovered && !readOnly);

  const resolvedStyle: React.CSSProperties = {
    ...style,
    stroke: isHighlighted ? activeHighlightStroke : style?.stroke,
    strokeWidth: selected
      ? baseStrokeWidth + 1
      : hovered && !readOnly
        ? baseStrokeWidth + 0.5
        : baseStrokeWidth,
    filter: selected
      ? "drop-shadow(0 0 5px rgb(var(--c-gold) / 0.45))"
      : undefined,
  };

  const showDelete = !readOnly && (Boolean(selected) || hovered);
  const showRenderer = Boolean(labelText) || showDelete;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        markerStart={markerStart}
        interactionWidth={0}
        style={resolvedStyle}
      />
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeOpacity={0}
        strokeWidth={24}
        className="react-flow__edge-interaction"
        style={{ cursor: readOnly ? "grab" : "pointer" }}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      />
      {showRenderer && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan inline-flex items-center gap-1"
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: readOnly ? "none" : "all",
              zIndex: selected ? 1000 : hovered ? 900 : undefined,
            }}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
          >
            {labelText && (
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!readOnly) {
                    data?.onSelect?.(
                      id,
                      e.shiftKey || e.metaKey || e.ctrlKey
                    );
                  }
                }}
                className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono-tech text-[10px] font-bold leading-tight shadow-sm transition-colors ${
                  selected
                    ? "border-gold bg-surface text-gold-light gold-border-glow"
                    : "border-gold-border bg-surface/95 text-gold hover:border-gold"
                }`}
              >
                {labelText}
              </button>
            )}
            {showDelete && (
              <button
                type="button"
                title={deleteLabel}
                aria-label={deleteLabel}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!readOnly) {
                    data?.onDelete?.(id);
                  }
                }}
                className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border border-signal-bright/70 bg-signal text-white shadow-md hover:bg-signal-bright focus:outline-none focus:ring-2 focus:ring-gold transition-colors"
              >
                <X className="h-3.5 w-3.5" strokeWidth={2.5} />
              </button>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const DeletableStepEdge = React.memo(DeletableStepEdgeInner);
