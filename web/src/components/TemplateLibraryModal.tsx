import React from "react";
import { LayoutTemplate, X, ArrowRight, Sparkles, Loader2 } from "lucide-react";
import { api } from "../api";
import { formatDefaultEpisodeName, pickUiList, pickUiText, useI18n } from "../i18n";
import { useStudioStore } from "../store";

/**
 * 黑白灰 × 拉絲暗金階層色票映射（嚴禁鮮紅與雜色）
 */
function resolveTemplateCardTone(accent?: string): { card: string; badge: string } {
  if (accent === "gold" || accent === "primary" || accent === "main" || accent === "signal" || accent === "red") {
    return {
      card: "border-gold-border hover:border-gold bg-panel",
      badge: "border border-gold-border bg-gold/15 text-gold",
    };
  }
  return {
    card: "border-stroke hover:border-gold-border bg-panel",
    badge: "border border-stroke bg-panel-high text-ink",
  };
}

function normalizeAccentGroup(raw?: string): string {
  const key = (raw || "").toLowerCase();
  if (key === "rose" || key === "red" || key === "signal") return "signal";
  if (key === "amber" || key === "emerald" || key === "violet" || key === "gold") return "gold";
  return "neutral";
}

export function TemplateLibraryModal() {
  const {
    templateModalOpen,
    setTemplateModalOpen,
    templates,
    currentProjectId,
    episodes,
    currentEpisodeId,
    revision,
    refreshProject,
    pushToast,
  } = useStudioStore();

  const [applyingId, setApplyingId] = React.useState<string | null>(null);
  const { t, isEn } = useI18n();

  if (!templateModalOpen || !currentProjectId) return null;

  const activeEpisodeName = formatDefaultEpisodeName(
    episodes.find((e) => e.episodeId === currentEpisodeId)?.name,
    isEn
  );

  const handleApply = async (templateId: string) => {
    setApplyingId(templateId);
    try {
      const tpl = templates.find((item) => item.id === templateId);
      const res = await api.applyTemplate(
        currentProjectId,
        templateId,
        revision,
        currentEpisodeId
      );
      await refreshProject(currentProjectId, true, currentEpisodeId);
      const displayTemplateName = isEn
        ? tpl?.nameEn || tpl?.name || res.templateName
        : res.templateName;
      pushToast(
        "success",
        t(
          `已一鍵鋪好「${res.templateName}」至【${activeEpisodeName}】（共 ${res.createdNodeIds.length} 張節點）！`,
          `Applied "${displayTemplateName}" to ${activeEpisodeName} (${res.createdNodeIds.length} nodes)!`
        )
      );
      setTemplateModalOpen(false);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setApplyingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4">
      <div className="chamfer-card flex max-h-[90dvh] w-full max-w-4xl flex-col border border-gold-border/70 bg-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-stroke bg-obsidian/80 px-4 sm:px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <LayoutTemplate className="h-4 w-4 text-gold shrink-0" />
            <div>
              <div className="text-sm font-semibold text-ink">
                {t("一鍵電影級工作流範本庫（", "One-Click Cinema Workflow Templates (")}
                <span className="font-mono-tech text-gold">{templates.length}</span>
                {t("）", ")")}
              </div>
              <div className="text-[11px] text-zinc-400">
                {t("將鋪入目前集數：", "Target Episode: ")}
                <strong className="text-gold">{activeEpisodeName}</strong>
                {t("（純本地 JSON 拓撲藍圖，預綁雙軌防呆規則）", " (JSON node blueprints)")}
              </div>
            </div>
          </div>
          <button
            onClick={() => setTemplateModalOpen(false)}
            title={t("關閉範本庫", "Close templates")}
            aria-label={t("關閉範本庫", "Close templates")}
            className="chamfer-sm p-1.5 text-zinc-400 hover:bg-panel-high hover:text-ink transition-colors duration-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {templates.map((tpl, tplIdx) => {
              const tone = resolveTemplateCardTone(normalizeAccentGroup(tpl.accent));
              const busy = applyingId === tpl.id;
              const categoryText = pickUiText(isEn, tpl.category, tpl.categoryEn);
              const badgeText = pickUiText(isEn, tpl.badge, tpl.badgeEn);
              const nameText = pickUiText(isEn, tpl.name, tpl.nameEn);
              const summaryText = pickUiText(isEn, tpl.summary, tpl.summaryEn);
              const flowSteps = pickUiList(isEn, tpl.flowPreview, tpl.flowPreviewEn);
              return (
                <div
                  key={tpl.id}
                  className={`chamfer-card flex flex-col justify-between border p-4 transition-colors duration-100 ${tone.card}`}
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-mono-tech text-[10px] font-medium text-zinc-400">
                        {String(tplIdx + 1).padStart(2, "0")} · {categoryText}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {badgeText && (
                          <span
                            className={`rounded-sm px-1.5 py-0.5 text-[10px] font-medium ${tone.badge}`}
                          >
                            {badgeText}
                          </span>
                        )}
                        <span className="font-mono-tech rounded-sm border border-gold-border/70 bg-obsidian px-1.5 py-0.5 text-[10px] font-bold text-gold">
                          {pickUiText(isEn, tpl.estimatedUsdHint, tpl.estimatedUsdHintEn)}
                        </span>
                      </div>
                    </div>

                    <h3 className="text-sm font-semibold text-ink">{nameText}</h3>
                    <p className="text-xs leading-relaxed text-zinc-400">{summaryText}</p>

                    {/* 視覺化節點流向預覽條 */}
                    <div className="flex flex-wrap items-center gap-1 rounded-sm bg-obsidian p-2 border border-stroke">
                      {flowSteps.map((step, idx) => (
                        <React.Fragment key={idx}>
                          <span className="rounded-sm bg-panel px-1.5 py-0.5 text-[10px] text-zinc-200 border border-stroke">
                            {step}
                          </span>
                          {idx < flowSteps.length - 1 && (
                            <ArrowRight className="h-3 w-3 text-gold shrink-0" />
                          )}
                        </React.Fragment>
                      ))}
                    </div>
                  </div>

                  <button
                    disabled={applyingId !== null}
                    onClick={() => void handleApply(tpl.id)}
                    className="chamfer-sm mt-3.5 inline-flex w-full items-center justify-center gap-1.5 bg-gold py-2 text-xs font-semibold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors duration-100"
                  >
                    {busy ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        {t("正在鋪上畫布...", "Applying to canvas...")}
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        {t("一鍵鋪上無限畫布", "Apply to Canvas")}
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
