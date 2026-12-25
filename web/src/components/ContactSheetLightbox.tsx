import React from "react";
import { ExternalLink, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { useIdeaStore } from "../ideaStore";

const ZOOM_LEVELS = [1, 1.5, 2, 3] as const;

/**
 * 全螢幕 2x2 拼圖與關鍵幀暗黑燈箱（ContactSheetLightbox — 黑金機密終端版）
 * - 支援 1x / 1.5x / 2x / 3x 縮放與滾動平移
 * - 支援 Escape / 點背景關閉、新分頁開原圖
 */
export function ContactSheetLightbox() {
  const { lightboxImage, closeLightbox } = useIdeaStore();
  const [zoom, setZoom] = React.useState<number>(1);

  React.useEffect(() => {
    setZoom(1);
  }, [lightboxImage?.url]);

  React.useEffect(() => {
    if (!lightboxImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeLightbox();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setZoom((cur) => {
          const next = ZOOM_LEVELS.find((z) => z > cur);
          return next ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
        });
      } else if (e.key === "-") {
        e.preventDefault();
        setZoom((cur) => {
          const prev = [...ZOOM_LEVELS].reverse().find((z) => z < cur);
          return prev ?? ZOOM_LEVELS[0];
        });
      } else if (e.key === "0") {
        e.preventDefault();
        setZoom(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxImage, closeLightbox]);

  if (!lightboxImage) return null;

  const zoomIn = () => {
    const next = ZOOM_LEVELS.find((z) => z > zoom);
    if (next) setZoom(next);
  };

  const zoomOut = () => {
    const prev = [...ZOOM_LEVELS].reverse().find((z) => z < zoom);
    if (prev) setZoom(prev);
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col bg-black/95 backdrop-blur-md pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      onClick={closeLightbox}
    >
      {/* 頂部黑金控制列 */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center justify-between gap-2 border-b border-stroke bg-surface/95 px-3 py-2.5 sm:px-4 shrink-0"
      >
        <div className="min-w-0">
          <div className="truncate text-xs sm:text-sm font-bold text-ink">
            {lightboxImage.title || "圖片檢視燈箱"}
          </div>
          {lightboxImage.subtitle && (
            <div className="truncate font-mono-tech text-[11px] text-gold">
              {lightboxImage.subtitle}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* 快捷倍率切換 */}
          <div className="hidden sm:flex items-center border border-stroke bg-obsidian p-0.5 text-[11px]">
            {ZOOM_LEVELS.map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setZoom(z)}
                className={`chamfer-sm px-2 py-1 font-mono-tech transition-colors ${
                  zoom === z
                    ? "bg-gold text-obsidian font-bold"
                    : "text-zinc-400 hover:text-ink"
                }`}
              >
                {z}x
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={zoomOut}
            disabled={zoom <= ZOOM_LEVELS[0]}
            title="縮小 (-)"
            className="chamfer-sm border border-stroke bg-panel p-2 text-zinc-200 hover:border-gold-border hover:text-gold disabled:opacity-35 transition-colors"
          >
            <ZoomOut className="h-4 w-4" />
          </button>

          <span className="sm:hidden min-w-[40px] text-center font-mono-tech text-xs text-gold">
            {zoom}x
          </span>

          <button
            type="button"
            onClick={zoomIn}
            disabled={zoom >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
            title="放大 (+)"
            className="chamfer-sm border border-stroke bg-panel p-2 text-zinc-200 hover:border-gold-border hover:text-gold disabled:opacity-35 transition-colors"
          >
            <ZoomIn className="h-4 w-4" />
          </button>

          {zoom !== 1 && (
            <button
              type="button"
              onClick={() => setZoom(1)}
              title="重設 1x (0)"
              className="chamfer-sm border border-gold-border bg-gold/10 p-2 text-gold hover:bg-gold/20 transition-colors"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          )}

          <a
            href={lightboxImage.url}
            target="_blank"
            rel="noopener noreferrer"
            title="於新分頁開啟原圖"
            className="chamfer-sm inline-flex items-center gap-1 border border-stroke bg-panel px-2.5 py-2 text-xs text-zinc-200 hover:border-gold-border hover:text-gold transition-colors"
          >
            <ExternalLink className="h-4 w-4" />
            <span className="hidden sm:inline">原圖</span>
          </a>

          <button
            type="button"
            onClick={closeLightbox}
            title="關閉 (Esc)"
            className="chamfer-sm border border-stroke bg-panel p-2 text-zinc-200 hover:border-signal hover:text-signal-bright transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 可滾動平移之畫布區域 */}
      <div className="flex-1 overflow-auto p-3 sm:p-6">
        <div className="flex min-h-full min-w-full items-center justify-center">
          <img
            src={lightboxImage.url}
            alt={lightboxImage.title || "檢視原圖"}
            onClick={(e) => {
              e.stopPropagation();
              setZoom((cur) => (cur === 1 ? 2 : 1));
            }}
            style={
              zoom === 1
                ? { maxHeight: "82dvh", maxWidth: "100%" }
                : { width: `${Math.round(zoom * 100)}%`, maxWidth: "none" }
            }
            className={`border border-gold-border/60 bg-obsidian object-contain shadow-2xl transition-all duration-150 ${
              zoom > 1 ? "cursor-zoom-out" : "cursor-zoom-in"
            }`}
          />
        </div>
      </div>

      {/* 底部精簡操作提示 */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center justify-between border-t border-stroke bg-surface/90 px-4 py-1.5 text-[11px] text-zinc-400 shrink-0"
      >
        <span>點擊圖片可快速切換 1x / 2x，放大後可自由拖動滾動檢視細節</span>
        <span className="hidden sm:inline font-mono-tech text-zinc-500">
          Esc 關閉 · +/- 縮放 · 0 重設
        </span>
      </div>
    </div>
  );
}
