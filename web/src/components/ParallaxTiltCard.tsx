import React from "react";

interface ParallaxTiltCardProps {
  children: React.ReactNode;
  className?: string;
  /** 最大傾斜角度（度，預設 3.5 度，保持高級電影調色台克制感） */
  maxTiltDeg?: number;
}

/**
 * 輕量級多層視差傾斜容器（用於空畫布主卡與重點展示卡）
 * 直接透過 CSS 變數驅動 3D 景深微傾與拉絲暗金高光移動，零 React 重繪。
 */
export function ParallaxTiltCard({
  children,
  className = "",
  maxTiltDeg = 3.5,
}: ParallaxTiltCardProps) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const sheenRef = React.useRef<HTMLDivElement | null>(null);

  const handleMove = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const el = ref.current;
      if (!el) return;
      if (
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ) {
        return;
      }
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = (e.clientX - rect.left) / rect.width;
      const ny = (e.clientY - rect.top) / rect.height;
      const rx = (0.5 - ny) * maxTiltDeg * 2;
      const ry = (nx - 0.5) * maxTiltDeg * 2;
      el.style.transform = `perspective(900px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(
        2
      )}deg) translate3d(0, -1px, 0)`;
      if (sheenRef.current) {
        sheenRef.current.style.opacity = "1";
        sheenRef.current.style.background = `radial-gradient(320px circle at ${(nx * 100).toFixed(
          1
        )}% ${(ny * 100).toFixed(1)}%, rgb(var(--c-gold) / 0.14), transparent 65%)`;
      }
    },
    [maxTiltDeg]
  );

  const handleLeave = React.useCallback(() => {
    if (ref.current) {
      ref.current.style.transform = "perspective(900px) rotateX(0deg) rotateY(0deg) translate3d(0, 0, 0)";
    }
    if (sheenRef.current) {
      sheenRef.current.style.opacity = "0";
    }
  }, []);

  return (
    <div
      ref={ref}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      style={{
        transition: "transform 240ms cubic-bezier(0.22, 1, 0.36, 1)",
        willChange: "transform",
      }}
      className={`relative overflow-hidden ${className}`}
    >
      <div
        ref={sheenRef}
        aria-hidden="true"
        style={{ transition: "opacity 240ms ease", opacity: 0 }}
        className="pointer-events-none absolute inset-0 z-10"
      />
      <div className="relative z-20">{children}</div>
    </div>
  );
}
