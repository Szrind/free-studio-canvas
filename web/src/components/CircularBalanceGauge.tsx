import React from "react";

interface CircularBalanceIconProps {
  /** Venice API 是否已設定連通 */
  veniceActive?: boolean;
  /** Renoise OAuth 是否已連線 */
  renoiseActive?: boolean;
  className?: string;
}

/**
 * 雙平台餘額同心圓環圖示（黑白灰 × 拉絲暗金雙模式：外圈暗金代表 Venice，內圈墨白代表 Renoise，斷線僅以微弱暗酒紅點提示）
 */
export function CircularBalanceIcon({
  veniceActive = true,
  renoiseActive = true,
  className = "w-4 h-4 shrink-0",
}: CircularBalanceIconProps) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      {/* 外環底軌 */}
      <circle cx="10" cy="10" r="7.5" stroke="rgb(var(--c-stroke))" strokeWidth="2.1" />
      {/* 外環拉絲暗金弧（Venice） */}
      <circle
        cx="10"
        cy="10"
        r="7.5"
        stroke={veniceActive ? "rgb(var(--c-gold))" : "rgb(var(--c-zinc-500))"}
        strokeWidth="2.1"
        strokeDasharray={veniceActive ? "36 48" : "14 48"}
        strokeLinecap="butt"
        transform="rotate(-90 10 10)"
      />
      {/* 內環（Renoise：已連線黑白高反差 ink／未連線暗酒紅微環） */}
      <circle
        cx="10"
        cy="10"
        r="3.2"
        stroke={renoiseActive ? "rgb(var(--c-ink))" : "rgb(var(--c-signal))"}
        strokeWidth="1.6"
      />
      {veniceActive && renoiseActive && (
        <circle cx="10" cy="10" r="1.2" fill="rgb(var(--c-gold))" />
      )}
    </svg>
  );
}

interface CircularBalanceGaugeProps {
  /** 0 - 100 圓環填滿比例 */
  pct: number;
  /** 圓心短字（例如 "USD"、"積分" 或 "82%"） */
  centerText: string;
  /** 主環顏色：gold（拉絲暗金）、white（主墨白）、signal（暗酒紅異常） */
  tone?: "gold" | "white" | "signal";
  /** 像素尺寸（預設 48） */
  size?: number;
}

/**
 * 精密圓形環狀餘額儀表（自動適配深黑暗金與淺白暗金雙模式）
 */
export function CircularBalanceGauge({
  pct,
  centerText,
  tone = "gold",
  size = 48,
}: CircularBalanceGaugeProps) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const r = 19;
  const circumference = 2 * Math.PI * r;
  const dash = (clamped / 100) * circumference;

  const strokeColor =
    tone === "gold"
      ? "rgb(var(--c-gold))"
      : tone === "signal"
      ? "rgb(var(--c-signal))"
      : "rgb(var(--c-ink))";
  const textClass =
    tone === "gold"
      ? "text-gold"
      : tone === "signal"
      ? "text-signal-bright"
      : "text-ink";

  return (
    <div
      className="relative shrink-0 flex items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="24" cy="24" r={r} stroke="rgb(var(--c-stroke))" strokeWidth="3.2" />
        <circle
          cx="24"
          cy="24"
          r={r}
          stroke={strokeColor}
          strokeWidth="3.2"
          strokeDasharray={`${dash.toFixed(1)} ${circumference.toFixed(1)}`}
          strokeLinecap="butt"
          transform="rotate(-90 24 24)"
        />
      </svg>
      <span
        className={`absolute font-mono-tech text-[10px] font-bold tracking-tight ${textClass}`}
      >
        {centerText}
      </span>
    </div>
  );
}
