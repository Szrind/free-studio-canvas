import React from "react";
import { ExternalLink, ImageOff, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { useI18n } from "../i18n";
import { useIdeaStore } from "../ideaStore";
import { useStudioStore } from "../store";
import { sanitizeSafeMediaUrl } from "../utils/safeMediaUrl";

const ZOOM_LEVELS = [1, 1.5, 2, 3] as const;

/**
 * 全螢幕 2x2 拼圖與關鍵幀暗黑燈箱（ContactSheetLightbox — 黑金機密終端版）
 * - 支援 1x / 1.5x / 2x / 3x 縮放與滾動平移、圖片載入失敗降級提示
 * - 捕獲階段攔截 Escape，避免關閉燈箱時同時誤關底層彈窗
 */
export function ContactSheetLightbox() {
  const lightboxImage = useIdeaStore((s) => s.lightboxImage);
  const closeLightbox = useIdeaStore((s) => s.closeLightbox);
  const currentProjectId = useStudioStore((s) => s.currentProjectId);
  const { t } = useI18n();
  const [zoom, setZoom] = React.useState<number>(1);
  const [imgError, setImgError] = React.useState<boolean>(false);

  const safeUrl =
    sanitizeSafeMediaUrl(
      lightboxImage?.url,
      lightboxImage?.projectId ?? currentProjectId
    ) || "";

  React.useEffect(() => {
    setZoom(1);
    setImgError(false);
  }, [safeUrl]);

  React.useEffect(() => {
    if (!safeUrl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeLightbox();
      } else if (!imgError && (e.key === "+" || e.key === "=")) {
        e.preventDefault();
        setZoom((cur) => {
          const next = ZOOM_LEVELS.find((z) => z > cur);
          return next ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
        });
      } else if (!imgError && e.key === "-") {
        e.preventDefault();
        setZoom((cur) => {
          const prev = [...ZOOM_LEVELS].reverse().find((z) => z < cur);
          return prev ?? ZOOM_LEVELS[0];
        });
      } else if (!imgError && e.key === "0") {
        e.preventDefault();
        setZoom(1);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [safeUrl, imgError, closeLightbox]);

  if (!lightboxImage || !safeUrl) return null;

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
            {lightboxImage.title || t("圖片檢視燈箱", "Image Lightbox")}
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
                disabled={imgError}
                onClick={() => setZoom(z)}
                className={`chamfer-sm px-2 py-1 font-mono-tech transition-colors disabled:opacity-35 ${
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
            disabled={imgError || zoom <= ZOOM_LEVELS[0]}
            title={t("縮小 (-)", "Zoom out (-)")}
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
            disabled={imgError || zoom >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
            title={t("放大 (+)", "Zoom in (+)")}
            className="chamfer-sm border border-stroke bg-panel p-2 text-zinc-200 hover:border-gold-border hover:text-gold disabled:opacity-35 transition-colors"
          >
            <ZoomIn className="h-4 w-4" />
          </button>

          {!imgError && zoom !== 1 && (
            <button
              type="button"
              onClick={() => setZoom(1)}
              title={t("重設 1x (0)", "Reset 1x (0)")}
              className="chamfer-sm border border-gold-border bg-gold/10 p-2 text-gold hover:bg-gold/20 transition-colors"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          )}

          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={t("於新分頁開啟原圖", "Open original in new tab")}
            className="chamfer-sm inline-flex items-center gap-1 border border-stroke bg-panel px-2.5 py-2 text-xs text-zinc-200 hover:border-gold-border hover:text-gold transition-colors"
          >
            <ExternalLink className="h-4 w-4" />
            <span className="hidden sm:inline">{t("原圖", "Original")}</span>
          </a>

          <button
            type="button"
            onClick={closeLightbox}
            title={t("關閉 (Esc)", "Close (Esc)")}
            aria-label={t("關閉燈箱", "Close lightbox")}
            className="chamfer-sm border border-stroke bg-panel p-2 text-zinc-200 hover:border-signal hover:text-signal-bright transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 可滾動平移之畫布區域 */}
      <div className="flex-1 overflow-auto p-3 sm:p-6">
        <div className="flex min-h-full min-w-full items-center justify-center">
          {imgError ? (
            <div
              onClick={(e) => e.stopPropagation()}
              className="chamfer-card flex max-w-sm flex-col items-center gap-3 border border-gold-border/60 bg-surface p-6 text-center text-xs text-zinc-300"
            >
              <ImageOff className="h-8 w-8 text-gold" />
              <div className="font-bold text-ink">
                {t("圖片無法載入", "Failed to load image")}
              </div>
              <p className="text-[11px] text-zinc-400">
                {t(
                  "縮圖檔案可能尚未同步、已移除或網路暫時中斷，可改於新分頁嘗試開啟原圖。",
                  "The preview image may be unavailable or temporarily unreachable. Try opening the original file in a new tab."
                )}
              </p>
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="chamfer-sm inline-flex items-center gap-1.5 border border-gold-border bg-gold/15 px-3 py-1.5 font-semibold text-gold-light hover:bg-gold/25 transition-colors"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {t("於新分頁開啟原圖", "Open Original")}
              </a>
            </div>
          ) : (
            <img
              src={safeUrl}
              alt={lightboxImage.title || t("檢視原圖", "Preview image")}
              onError={() => setImgError(true)}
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
          )}
        </div>
      </div>

      {/* 底部精簡操作提示 */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center justify-between border-t border-stroke bg-surface/90 px-4 py-1.5 text-[11px] text-zinc-400 shrink-0"
      >
        <span>
          {t(
            "點擊圖片可快速切換 1x / 2x，放大後可自由拖動滾動檢視細節",
            "Click image to toggle 1x / 2x; scroll or pan when zoomed"
          )}
        </span>
        <span className="hidden sm:inline font-mono-tech text-zinc-500">
          {t("Esc 關閉 · +/- 縮放 · 0 重設", "Esc close · +/- zoom · 0 reset")}
        </span>
      </div>
    </div>
  );
}
