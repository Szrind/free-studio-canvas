import React from "react";

interface ParallaxBackdropProps {
  /** 可選：串接 React Flow 畫布平移與縮放（即時驅動多層景深視差，不觸發 React 重繪） */
  viewportRef?: React.MutableRefObject<{ x: number; y: number; zoom: number }>;
  /** 啟用滑鼠微傾角視差（預設 true） */
  enablePointer?: boolean;
  /** 顯示 21:9 電影構圖十字線與刻度（畫布模式預設 true，彈窗／行動殼可關閉減少干擾） */
  showCinemaGuides?: boolean;
  className?: string;
}

/**
 * 三層 GPU 景深視差背景（Monochrome Atelier × Brushed Antique Gold）
 * - Layer 1（0.14x 遠景）：拉絲暗金極微光暈與深景暗角
 * - Layer 2（0.34x 中遠景）：112px 電影寬銀幕十字準星與建築基準線
 * - Layer 3（0.72x 近景）：28px 精密暗金微點陣，與 1.0x 前景節點形成四階景深層次
 * 採用 requestAnimationFrame 阻尼插值直接寫入 transform: translate3d，60fps 零重繪並遵守 prefers-reduced-motion。
 */
export function ParallaxBackdrop({
  viewportRef,
  enablePointer = true,
  showCinemaGuides = true,
  className = "",
}: ParallaxBackdropProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const layerFarRef = React.useRef<HTMLDivElement | null>(null);
  const layerMidRef = React.useRef<HTMLDivElement | null>(null);
  const layerNearRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) return;

    let rafId = 0;
    let targetPx = 0;
    let targetPy = 0;
    let curPx = 0;
    let curPy = 0;
    let curVx = 0;
    let curVy = 0;

    const onPointerMove = (e: PointerEvent) => {
      if (!enablePointer) return;
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      // 正規化至 -1 .. +1
      targetPx = (e.clientX / w - 0.5) * 2;
      targetPy = (e.clientY / h - 0.5) * 2;
    };

    const onPointerLeave = () => {
      targetPx = 0;
      targetPy = 0;
    };

    if (enablePointer) {
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      window.addEventListener("pointerleave", onPointerLeave, { passive: true });
    }

    const tick = () => {
      const vp = viewportRef?.current;
      const goalVx = vp ? vp.x : 0;
      const goalVy = vp ? vp.y : 0;

      // 絲滑低通阻尼插值
      curPx += (targetPx - curPx) * 0.08;
      curPy += (targetPy - curPy) * 0.08;
      curVx += (goalVx - curVx) * 0.16;
      curVy += (goalVy - curVy) * 0.16;

      // Layer 1（遠景光暈）：0.14x 平移 ＋ 輕微滑鼠反相漂移
      if (layerFarRef.current) {
        const fx = (curVx * 0.14) % 320 + curPx * -18;
        const fy = (curVy * 0.14) % 320 + curPy * -14;
        layerFarRef.current.style.transform = `translate3d(${fx.toFixed(1)}px, ${fy.toFixed(1)}px, 0)`;
      }

      // Layer 2（中景 112px 電影建築基準網格）：0.34x 平移 ＋ 中階滑鼠視差
      if (layerMidRef.current) {
        const mx = ((curVx * 0.34) % 112) + curPx * -10;
        const my = ((curVy * 0.34) % 112) + curPy * -8;
        layerMidRef.current.style.transform = `translate3d(${mx.toFixed(1)}px, ${my.toFixed(1)}px, 0)`;
      }

      // Layer 3（近景 28px 暗金微點陣）：0.72x 平移 ＋ 近階滑鼠視差
      if (layerNearRef.current) {
        const nx = ((curVx * 0.72) % 28) + curPx * -4;
        const ny = ((curVy * 0.72) % 28) + curPy * -3;
        layerNearRef.current.style.transform = `translate3d(${nx.toFixed(1)}px, ${ny.toFixed(1)}px, 0)`;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (enablePointer) {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerleave", onPointerLeave);
      }
    };
  }, [viewportRef, enablePointer]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden select-none ${className}`}
    >
      {/* Layer 1：遠景暗金氛圍光場（0.14x 視差層） */}
      <div
        ref={layerFarRef}
        className="parallax-layer-far absolute -inset-24 will-change-transform"
      />

      {/* Layer 2：中遠景 112px 電影構圖建築基準線與十字準星（0.34x 視差層） */}
      {showCinemaGuides && (
        <div
          ref={layerMidRef}
          className="parallax-layer-mid absolute -inset-32 will-change-transform"
        />
      )}

      {/* Layer 3：近景 28px 精密暗金微點陣（0.72x 視差層） */}
      <div
        ref={layerNearRef}
        className="parallax-layer-near absolute -inset-16 will-change-transform"
      />

      {/* 頂層極柔影廳邊緣暗角（穩定框住前景焦點） */}
      <div className="parallax-vignette absolute inset-0" />
    </div>
  );
}
