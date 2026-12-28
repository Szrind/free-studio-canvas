import React from "react";
import type {
  CameraStyleCategory,
  FilmLookCategory,
  FilmLookMediumType,
  FilmLookPreset,
} from "@studio/shared";
import {
  Camera,
  Check,
  Copy,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api } from "../api";
import { formatFocalLengthHint, pickUiList, pickUiText, useI18n } from "../i18n";
import { useStudioStore } from "../store";
import { CameraMotionPreview } from "./CameraMotionPreview";

type ModalTab = "looks" | "cameras" | "custom";

const LOOK_CATEGORY_FILTERS: Array<{
  id: "all" | FilmLookCategory;
  labelZh: string;
  labelEn: string;
}> = [
  { id: "all", labelZh: "全部", labelEn: "All" },
  { id: "eastern_dark", labelZh: "東方志怪暗黑", labelEn: "Eastern Dark" },
  { id: "cinema_master", labelZh: "國際實拍電影", labelEn: "Live-Action Cinema" },
  { id: "anime_2d", labelZh: "日系／國風 2D 動漫", labelEn: "2D Anime" },
  { id: "stylized_3d", labelZh: "3D 國漫／風格化動畫", labelEn: "3D Stylized" },
  { id: "custom", labelZh: "我的自訂", labelEn: "My Custom" },
];

const MEDIUM_BADGE_MAP: Record<
  FilmLookMediumType,
  { labelZh: string; labelEn: string; className: string }
> = {
  live_action: {
    labelZh: "實拍電影",
    labelEn: "Live-Action",
    className: "rounded-sm border border-white/25 bg-black/80 text-[#F3F3F4]",
  },
  anime_2d: {
    labelZh: "2D 動漫",
    labelEn: "2D Anime",
    className: "rounded-sm border border-[#B3924D]/80 bg-black/85 text-[#D4BA82] font-bold",
  },
  stylized_3d: {
    labelZh: "3D 動畫",
    labelEn: "3D Stylized",
    className: "rounded-sm border border-white/35 bg-black/85 text-[#F3F3F4] font-bold",
  },
};

const CAMERA_CATEGORY_FILTERS: Array<{
  id: "all" | CameraStyleCategory;
  labelZh: string;
  labelEn: string;
}> = [
  { id: "all", labelZh: "全部", labelEn: "All" },
  { id: "push_pull", labelZh: "推拉變速", labelEn: "Push / Pull" },
  { id: "pan_crane", labelZh: "平移升降", labelEn: "Pan / Crane" },
  { id: "angle", labelZh: "機位角度", labelEn: "Angles" },
  { id: "framing", labelZh: "構圖調度", labelEn: "Framing" },
  { id: "tracking", labelZh: "跟拍環繞", labelEn: "Tracking" },
  { id: "optical", labelZh: "光學特寫", labelEn: "Optical" },
];

const CAMERA_MOOD_FILTERS: Array<{ id: string; labelZh: string; labelEn: string }> = [
  { id: "all", labelZh: "全部體感", labelEn: "All Moods" },
  { id: "壓迫詭譎", labelZh: "壓迫詭譎", labelEn: "Dread & Suspense" },
  { id: "對峙文戲", labelZh: "對峙文戲", labelEn: "Tense Dialogue" },
  { id: "動作爆發", labelZh: "動作爆發", labelEn: "Action Impact" },
  { id: "揭示反轉", labelZh: "揭示反轉", labelEn: "Reveal & Twist" },
  { id: "孤寂收尾", labelZh: "孤寂收尾", labelEn: "Solitary Ending" },
  { id: "沉浸主觀", labelZh: "沉浸主觀", labelEn: "Immersive POV" },
  { id: "細節敘事", labelZh: "細節敘事", labelEn: "Tactile Detail" },
];

const DIRECTOR_CAMERA_COMBOS: Array<{
  id: string;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
  cameraIds: string[];
}> = [
  {
    id: "combo_dark_folk",
    titleZh: "暗黑民俗壓迫組",
    titleEn: "Dark Folk Suspense Pack",
    subtitleZh: "懸疑氛圍主力・克制靜止＋側身窺視＋緩推",
    subtitleEn: "Restrained locked frame, profile staging & slow push-in",
    cameraIds: [
      "static_locked_breathing",
      "profile_60_staging",
      "slow_dolly_in",
      "foreground_wipe_reveal",
    ],
  },
  {
    id: "combo_dialogue",
    titleZh: "高張力對峙文戲組",
    titleEn: "Tense Dialogue Pack",
    subtitleZh: "防跳軸防串臉・過肩髒前景＋抽焦＋以光代鏡",
    subtitleEn: "Dirty OTS, rack focus, bokeh isolation & light sweep",
    cameraIds: [
      "dirty_ots_dialogue",
      "rack_focus",
      "shallow_bokeh_isolation",
      "dynamic_light_sweep",
    ],
  },
  {
    id: "combo_action",
    titleZh: "冷兵器動作爆發組",
    titleEn: "Steel Combat Action Pack",
    subtitleZh: "低掠急衝＋手持呼吸＋甩鏡＋超慢動作定格",
    subtitleEn: "Low ground skim, handheld track, whip pan & bullet-time",
    cameraIds: [
      "low_sweeping_ground",
      "handheld_track",
      "whip_pan_cut",
      "bullet_time_slowmo",
    ],
  },
  {
    id: "combo_epic_reveal",
    titleZh: "史詩宏闊揭示組",
    titleEn: "Epic Scale Reveal Pack",
    subtitleZh: "低角仰拍＋搖臂拉升＋緩拉抽離＋上帝視角",
    subtitleEn: "Low tilt-up, crane rise, slow pull-out & god's-eye",
    cameraIds: [
      "low_angle_tilt_up",
      "crane_jib_rise",
      "slow_dolly_out",
      "overhead_godseye",
    ],
  },
];

const MAX_LOCKED_CAMERAS = 5;

/**
 * 電影視覺風格 × 鏡頭語言視覺預覽庫（StyleLibraryModal — 黑金機密終端版）
 * - 選定後 AI 編導引擎（含網頁直調與外部 MCP）全鏈路自動參照
 * - 3 大分頁：電影視覺風格 (12+) / 鏡頭運鏡語言 (32 動態軌跡＋體感快篩＋導演組合包) / + 自訂風格 ＆ 導演補充
 */
export function StyleLibraryModal() {
  const {
    styleModalOpen,
    setStyleModalOpen,
    styleLibrary,
    activeStyle,
    currentProjectId,
    manifest,
    updateProjectStyle,
    saveCustomFilmLook,
    deleteCustomFilmLook,
    addActiveStyleToCanvas,
    refreshProject,
    pushToast,
  } = useStudioStore();

  const [tab, setTab] = React.useState<ModalTab>("looks");
  const [lookCategory, setLookCategory] = React.useState<"all" | FilmLookCategory>("all");
  const [lookQuery, setLookQuery] = React.useState<string>("");
  const [cameraCategory, setCameraCategory] = React.useState<"all" | CameraStyleCategory>("all");
  const [cameraMood, setCameraMood] = React.useState<string>("all");
  const [cameraQuery, setCameraQuery] = React.useState<string>("");
  const [copiedCamId, setCopiedCamId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const { t, isEn } = useI18n();
  const [uploadingRef, setUploadingRef] = React.useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(null);

  // 自訂電影風格表單狀態
  const [customName, setCustomName] = React.useState("");
  const [customEnName, setCustomEnName] = React.useState("");
  const [customMediumType, setCustomMediumType] = React.useState<FilmLookMediumType>("live_action");
  const [customSubtitle, setCustomSubtitle] = React.useState("");
  const [customPreviewUrl, setCustomPreviewUrl] = React.useState("");
  const [customFilmStock, setCustomFilmStock] = React.useState("");
  const [customLighting, setCustomLighting] = React.useState("");
  const [swatch1, setSwatch1] = React.useState("#111114");
  const [swatch2, setSwatch2] = React.useState("#3F3F46");
  const [swatch3, setSwatch3] = React.useState("#B3924D");
  const [primary65, setPrimary65] = React.useState("");
  const [secondary25, setSecondary25] = React.useState("");
  const [baseAccent10, setBaseAccent10] = React.useState("");
  const [customPromptBlock, setCustomPromptBlock] = React.useState("");
  const [customAvoidRules, setCustomAvoidRules] = React.useState("");

  // 額外導演視覺備註（customDirectorNote）
  const [directorNote, setDirectorNote] = React.useState("");

  React.useEffect(() => {
    if (styleModalOpen) {
      setDirectorNote(activeStyle?.profile.customDirectorNote || "");
      setConfirmDeleteId(null);
    }
  }, [styleModalOpen, activeStyle?.profile.customDirectorNote]);

  React.useEffect(() => {
    if (!styleModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setStyleModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [styleModalOpen, setStyleModalOpen]);

  const allLooks: FilmLookPreset[] = React.useMemo(() => {
    const builtIn = styleLibrary?.filmLooks ?? [];
    const customs = activeStyle?.customFilmLooks ?? [];
    return [...builtIn, ...customs];
  }, [styleLibrary, activeStyle]);

  const filteredLooks = React.useMemo(() => {
    const q = lookQuery.trim().toLowerCase();
    return allLooks.filter((l) => {
      if (lookCategory === "custom") {
        if (!l.isCustom && l.category !== "custom") return false;
      } else if (lookCategory !== "all" && l.category !== lookCategory) {
        return false;
      }
      if (q) {
        const hay = [
          l.name,
          l.enName,
          l.subtitle,
          l.subtitleEn,
          l.filmStock,
          l.filmStockEn,
          l.lightingDirection,
          l.lightingDirectionEn,
          l.colorPalette.primary65,
          l.colorPalette.secondary25,
          l.colorPalette.baseAccent10,
          l.colorPaletteEn?.primary65,
          l.colorPaletteEn?.secondary25,
          l.colorPaletteEn?.baseAccent10,
          l.textureRules,
          l.textureRulesEn,
          l.audioHint,
          l.audioHintEn,
          l.directorPromptBlock,
          l.directorPromptBlockEn,
          l.avoidRules,
          l.avoidRulesEn,
          l.mediumType,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allLooks, lookCategory, lookQuery]);

  const allCameras = React.useMemo(() => styleLibrary?.cameraStyles ?? [], [styleLibrary]);

  const filteredCameras = React.useMemo(() => {
    const q = cameraQuery.trim().toLowerCase();
    return allCameras.filter((c) => {
      if (cameraCategory !== "all" && c.category !== cameraCategory) return false;
      if (cameraMood !== "all") {
        const moodDef = CAMERA_MOOD_FILTERS.find((m) => m.id === cameraMood);
        const hasZh = (c.moodTags ?? []).includes(cameraMood);
        const hasEn = moodDef ? (c.moodTagsEn ?? []).includes(moodDef.labelEn) : false;
        if (!hasZh && !hasEn) return false;
      }
      if (q) {
        const hay = [
          c.name,
          c.enName,
          c.feelingEffect,
          c.feelingEffectEn,
          c.whenToUse,
          c.whenToUseEn,
          c.summary,
          c.summaryEn,
          c.physicalMovePrompt,
          c.enMovePrompt,
          c.blockingTip,
          c.blockingTipEn,
          c.focalLengthHint,
          c.shotSizeHint,
          c.shotSizeHintEn,
          ...(c.moodTags ?? []),
          ...(c.moodTagsEn ?? []),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allCameras, cameraCategory, cameraMood, cameraQuery]);

  const imageAssets = React.useMemo(
    () => (manifest?.assets ?? []).filter((a) => a.mediaType === "image" && Boolean(a.httpUrl)),
    [manifest]
  );

  if (!styleModalOpen) return null;

  const lockedLook = activeStyle?.activeFilmLook ?? null;
  const lockedCameras = activeStyle?.activeCameraStyles ?? [];
  const lockedCameraIds = activeStyle?.profile.cameraStyleIds ?? [];
  const lockedNote = activeStyle?.profile.customDirectorNote?.trim() || "";
  const hasAnyLocked = Boolean(lockedLook || lockedCameras.length > 0 || lockedNote);

  const handleToggleLook = async (lookId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const nextId = lockedLook?.id === lookId ? null : lookId;
      await updateProjectStyle({ filmLookId: nextId });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCamera = async (camId: string) => {
    if (busy) return;
    const exists = lockedCameraIds.includes(camId);
    if (!exists && lockedCameraIds.length >= MAX_LOCKED_CAMERAS) {
      pushToast(
        "warn",
        t(
          `最多可同時鎖定 ${MAX_LOCKED_CAMERAS} 種主力運鏡，請先取消其中 1 種`,
          `Up to ${MAX_LOCKED_CAMERAS} primary camera motions can be locked — remove one first`
        )
      );
      return;
    }
    const nextIds = exists
      ? lockedCameraIds.filter((id) => id !== camId)
      : [...lockedCameraIds, camId];
    setBusy(true);
    try {
      await updateProjectStyle({ cameraStyleIds: nextIds });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyCameraCombo = async (combo: (typeof DIRECTOR_CAMERA_COMBOS)[number]) => {
    if (busy) return;
    const validIds = combo.cameraIds.filter((id) => allCameras.some((c) => c.id === id));
    if (validIds.length === 0) return;
    setBusy(true);
    try {
      await updateProjectStyle({ cameraStyleIds: validIds });
      const title = t(combo.titleZh, combo.titleEn);
      pushToast(
        "success",
        t(
          `已套用導演組合包「${title}」（${validIds.length} 種運鏡）`,
          `Applied "${title}" (${validIds.length} camera motions)`
        )
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCameraPrompt = async (
    e: React.MouseEvent,
    cam: (typeof allCameras)[number]
  ) => {
    e.stopPropagation();
    const shotSize = pickUiText(isEn, cam.shotSizeHint, cam.shotSizeHintEn);
    const lines = isEn
      ? [
          `[${cam.enName || cam.name}] Lens ${formatFocalLengthHint(cam.focalLengthHint, true)}${shotSize ? ` | Framing ${shotSize}` : ""}`,
          ...(cam.enMovePrompt ? [cam.enMovePrompt] : []),
        ]
      : [
          `【${cam.name} / ${cam.enName}】焦段 ${cam.focalLengthHint}${shotSize ? `｜景別 ${shotSize}` : ""}`,
          cam.physicalMovePrompt,
          ...(cam.enMovePrompt ? [`EN: ${cam.enMovePrompt}`] : []),
        ];
    const camDisplayName = pickUiText(isEn, cam.name, cam.enName);
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopiedCamId(cam.id);
      pushToast(
        "success",
        t(
          `已複製「${camDisplayName}」中英運鏡描述`,
          `Copied motion prompt for "${camDisplayName}"`
        )
      );
      window.setTimeout(() => {
        setCopiedCamId((cur) => (cur === cam.id ? null : cur));
      }, 1800);
    } catch {
      pushToast(
        "warn",
        t("無法寫入剪貼簿，請手動複製文字", "Clipboard unavailable — please copy manually")
      );
    }
  };

  const handleClearAllStyle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await updateProjectStyle({
        filmLookId: null,
        cameraStyleIds: [],
        customDirectorNote: "",
      });
      setDirectorNote("");
    } finally {
      setBusy(false);
    }
  };

  const handlePlaceOnCanvas = async () => {
    if (busy || !hasAnyLocked) return;
    setBusy(true);
    try {
      await addActiveStyleToCanvas();
    } finally {
      setBusy(false);
    }
  };

  const handleUploadStyleStill = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !currentProjectId) return;
    setUploadingRef(true);
    try {
      const fd = new FormData();
      fd.append("assetRole", "style");
      fd.append("addToCanvas", "false");
      fd.append("file", file);
      const res = await api.uploadAsset(currentProjectId, fd);
      const uploadedUrl = (res.asset as { httpUrl?: string } | undefined)?.httpUrl || "";
      if (uploadedUrl) {
        setCustomPreviewUrl(uploadedUrl);
        pushToast(
          "success",
          t(`已上傳參考劇照「${file.name}」`, `Uploaded reference still "${file.name}"`)
        );
      } else {
        pushToast(
          "warn",
          t(
            "上傳成功但未取得圖片網址，請從專案資產重新選擇",
            "Uploaded, but no image URL returned — please pick it from project assets"
          )
        );
      }
      await refreshProject(currentProjectId, true);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setUploadingRef(false);
      e.target.value = "";
    }
  };

  const handleSaveCustomLook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim() || busy) return;
    setBusy(true);
    try {
      const saved = await saveCustomFilmLook({
        name: customName.trim(),
        enName: customEnName.trim(),
        mediumType: customMediumType,
        subtitle: customSubtitle.trim(),
        previewUrl: customPreviewUrl.trim(),
        filmStock:
          customFilmStock.trim() ||
          t("Kodak Vision3 500T 變形寬銀幕", "Kodak Vision3 500T Anamorphic"),
        lightingDirection: customLighting.trim(),
        colorPalette: {
          primary65: primary65.trim() || t("深沉暗部與低飽和主色 65%", "Deep dark dominant tone 65%"),
          secondary25:
            secondary25.trim() || t("質感牆面與環境中間調 25%", "Textured ambient mid-tone 25%"),
          baseAccent10:
            baseAccent10.trim() || t("單點暖金或微弱光源勾邊 10%", "Subtle warm rim accent 10%"),
          hexSwatches: [swatch1, swatch2, swatch3],
        },
        directorPromptBlock: customPromptBlock.trim(),
        avoidRules: customAvoidRules.trim(),
        category: "custom",
        isCustom: true,
      });
      if (saved) {
        setCustomName("");
        setCustomEnName("");
        setCustomSubtitle("");
        setCustomLighting("");
        setCustomPromptBlock("");
        setCustomAvoidRules("");
        setCustomPreviewUrl("");
        setTab("looks");
        setLookCategory("custom");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDirectorNote = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await updateProjectStyle({ customDirectorNote: directorNote.trim() });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-2 sm:p-4 backdrop-blur-sm"
      onClick={() => setStyleModalOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="chamfer-card gold-border-glow flex h-[94dvh] sm:h-[90dvh] w-full max-w-6xl flex-col border border-gold-border bg-surface shadow-2xl overflow-hidden"
      >
        {/* 頂部主標題列 */}
        <header className="flex items-center justify-between gap-2 border-b border-stroke bg-obsidian/80 px-4 py-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="chamfer-sm flex h-8 w-8 items-center justify-center border border-gold-border bg-gold/15 text-gold shrink-0">
              <Film className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm sm:text-base font-bold text-ink">
                {t("電影視覺風格 × 鏡頭語言預覽庫", "Film & Anime Styles × Live Camera Motions")}
              </h2>
              <p className="truncate text-[11px] text-zinc-400">
                {t(
                  "鎖定後 AI 編導（網頁直調與 26 支 MCP）將自動參照此風格基準執行分鏡與生片詞",
                  "Lock a visual look & up to 5 camera motions — synced automatically to your AI agents via web & MCP"
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setStyleModalOpen(false)}
            title={t("關閉風格庫 (Esc)", "Close Style Library (Esc)")}
            aria-label={t("關閉風格庫", "Close Style Library")}
            className="chamfer-sm border border-stroke bg-panel p-2 text-zinc-400 hover:border-gold-border hover:text-gold transition-colors shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* 固定頂部總覽條：目前已鎖定風格基準 */}
        <div className="border-b border-gold-border/60 bg-panel/95 px-4 py-2.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0 flex-1">
              <span className="inline-flex items-center gap-1.5 font-bold text-gold shrink-0">
                <Lock className="h-3.5 w-3.5" />
                {t("目前已鎖定風格基準", "Locked Style Profile")}
              </span>

              {lockedLook ? (
                <div className="chamfer-sm flex items-center gap-2 border border-gold-border bg-obsidian px-2 py-1 max-w-full">
                  {lockedLook.previewUrl ? (
                    <img
                      src={lockedLook.previewUrl}
                      alt={pickUiText(isEn, lockedLook.name, lockedLook.enName)}
                      className="h-6 w-14 object-cover border border-stroke shrink-0"
                    />
                  ) : (
                    <div className="flex h-6 w-10 overflow-hidden border border-stroke shrink-0">
                      {lockedLook.colorPalette.hexSwatches.slice(0, 3).map((hex, i) => (
                        <span
                          key={i}
                          className="flex-1 h-full"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-bold text-ink max-w-[180px]">
                      {pickUiText(isEn, lockedLook.name, lockedLook.enName)}
                    </div>
                    <div className="truncate font-mono-tech text-[9px] text-gold max-w-[180px]">
                      {lockedLook.mediumType === "anime_2d"
                        ? t(
                            "2D 動漫模式（自動關閉真人毛孔）",
                            "2D Anime Mode (live-action pores off)"
                          )
                        : lockedLook.mediumType === "stylized_3d"
                        ? t(
                            "3D 動畫模式（自動切換風格化渲染）",
                            "3D Stylized Mode (stylized render)"
                          )
                        : pickUiText(isEn, lockedLook.filmStock, lockedLook.filmStockEn)}
                    </div>
                  </div>
                </div>
              ) : (
                <span className="border border-dashed border-stroke bg-obsidian/60 px-2.5 py-1 text-[11px] text-zinc-400">
                  {t("尚未鎖定電影影調", "No Film Look Locked")}
                </span>
              )}

              {/* 已鎖定運鏡標籤（最多 5 個） */}
              {lockedCameras.map((cam) => (
                <button
                  key={cam.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggleCamera(cam.id)}
                  title={t("點擊移除此運鏡", "Click to remove camera motion")}
                  className="chamfer-sm inline-flex items-center gap-1 whitespace-nowrap border border-gold-border bg-gold/15 px-2 py-1 text-[11px] font-semibold text-gold-light hover:bg-signal/15 hover:border-signal hover:text-signal-bright transition-colors"
                >
                  <Camera className="h-3 w-3" />
                  <span>{pickUiText(isEn, cam.name, cam.enName)}</span>
                  <X className="h-3 w-3 opacity-80" />
                </button>
              ))}

              {lockedNote && (
                <span className="border border-stroke bg-obsidian px-2 py-1 text-[10px] text-zinc-300 truncate max-w-[180px]">
                  {t("備註：", "Note: ")}
                  {lockedNote}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={busy || !hasAnyLocked}
                onClick={() => void handlePlaceOnCanvas()}
                className="chamfer-sm inline-flex items-center gap-1.5 bg-gold px-3 py-1.5 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Layers className="h-3.5 w-3.5" />
                )}
                {t("鋪上本集畫布", "Place on Canvas")}
              </button>

              {hasAnyLocked && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleClearAllStyle()}
                  className="chamfer-sm inline-flex items-center gap-1 border border-signal/60 bg-signal/15 px-2.5 py-1.5 text-xs font-semibold text-signal-bright hover:bg-signal/25 disabled:opacity-40 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("清除鎖定", "Clear Lock")}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 3 大主分頁列 */}
        <div className="grid grid-cols-3 border-b border-stroke bg-obsidian/70 text-xs shrink-0">
          <button
            type="button"
            onClick={() => setTab("looks")}
            className={`flex items-center justify-center gap-1 px-1.5 py-2.5 font-bold transition-colors whitespace-nowrap text-[11px] sm:text-xs ${
              tab === "looks"
                ? "border-b-2 border-gold bg-gold/10 text-gold"
                : "text-zinc-400 hover:text-ink"
            }`}
          >
            <Film className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t("電影動漫風格", "Film Looks")} ({allLooks.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab("cameras")}
            className={`flex items-center justify-center gap-1 px-1.5 py-2.5 font-bold transition-colors whitespace-nowrap text-[11px] sm:text-xs ${
              tab === "cameras"
                ? "border-b-2 border-gold bg-gold/10 text-gold"
                : "text-zinc-400 hover:text-ink"
            }`}
          >
            <Camera className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {t("鏡頭運鏡", "Cameras")} ({allCameras.length})
              {lockedCameraIds.length > 0 ? ` · ${lockedCameraIds.length}/${MAX_LOCKED_CAMERAS}` : ""}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setTab("custom")}
            className={`flex items-center justify-center gap-1 px-1.5 py-2.5 font-bold transition-colors whitespace-nowrap text-[11px] sm:text-xs ${
              tab === "custom"
                ? "border-b-2 border-gold bg-gold/10 text-gold"
                : "text-zinc-400 hover:text-ink"
            }`}
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t("自訂風格", "Custom")}</span>
          </button>
        </div>

        {/* 分頁主內容捲動區 */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-4 text-xs">
          {/* === 分頁 1：電影與動漫視覺風格（30 套真實 21:9 預覽） === */}
          {tab === "looks" && (
            <>
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {LOOK_CATEGORY_FILTERS.map((cat) => {
                    const count =
                      cat.id === "all"
                        ? allLooks.length
                        : cat.id === "custom"
                        ? allLooks.filter((l) => l.isCustom || l.category === "custom").length
                        : allLooks.filter((l) => l.category === cat.id).length;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setLookCategory(cat.id)}
                        className={`chamfer-sm border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                          lookCategory === cat.id
                            ? "border-gold bg-gold text-obsidian"
                            : "border-stroke bg-panel text-zinc-300 hover:border-gold-border hover:text-gold"
                        }`}
                      >
                        {t(cat.labelZh, cat.labelEn)}
                        <span className="ml-1 font-mono-tech text-[10px] opacity-75">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="relative w-full lg:w-64 shrink-0">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    value={lookQuery}
                    onChange={(e) => setLookQuery(e.target.value)}
                    placeholder={t(
                      "搜尋實拍、動漫、水墨、油畫、機甲...",
                      "Search live-action, anime, ink, oil, mecha..."
                    )}
                    className="w-full border border-stroke bg-obsidian pl-8 pr-7 py-1.5 text-base sm:text-xs text-ink placeholder:text-zinc-500 focus:border-gold focus:outline-none"
                  />
                  {lookQuery && (
                    <button
                      type="button"
                      onClick={() => setLookQuery("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-ink"
                      title={t("清除搜尋", "Clear search")}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span>
                  {t(
                    "點選任一風格立即鎖定；鎖定「2D 動漫／3D 動畫」時，AI 編導引擎會自動切換為動畫渲染語法並關閉真人皮膚毛孔規則",
                    "Click any style to lock it. Locking 2D Anime or 3D Stylized automatically switches AI prompt rules away from live-action skin pores."
                  )}
                </span>
                <span className="font-mono-tech text-[10px] text-zinc-500">
                  {t(
                    `顯示 ${filteredLooks.length} / ${allLooks.length} 套`,
                    `Showing ${filteredLooks.length} / ${allLooks.length}`
                  )}
                </span>
              </div>

              {filteredLooks.length === 0 ? (
                <div className="chamfer-card border border-dashed border-stroke py-16 text-center space-y-3">
                  <div className="text-sm font-semibold text-zinc-300">
                    {t("此分類尚無電影視覺風格", "No visual styles in this category")}
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab("custom")}
                    className="chamfer-sm inline-flex items-center gap-1.5 bg-gold px-4 py-2 text-xs font-bold text-obsidian hover:bg-gold-light"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t("前往建立自訂電影風格", "Create Custom Style")}
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {filteredLooks.map((look) => {
                    const isSelected = lockedLook?.id === look.id;
                    const isConfirmingDel = confirmDeleteId === look.id;
                    const lookTitle = pickUiText(isEn, look.name, look.enName);
                    const lookFilmStock = pickUiText(isEn, look.filmStock, look.filmStockEn);
                    const lookSubtitle = pickUiText(isEn, look.subtitle, look.subtitleEn);
                    const lookLighting = pickUiText(
                      isEn,
                      look.lightingDirection,
                      look.lightingDirectionEn
                    );
                    const paletteTitles = [
                      pickUiText(isEn, look.colorPalette.primary65, look.colorPaletteEn?.primary65),
                      pickUiText(
                        isEn,
                        look.colorPalette.secondary25,
                        look.colorPaletteEn?.secondary25
                      ),
                      pickUiText(
                        isEn,
                        look.colorPalette.baseAccent10,
                        look.colorPaletteEn?.baseAccent10
                      ),
                    ];
                    const lookTexture = pickUiText(isEn, look.textureRules, look.textureRulesEn);
                    const lookAudioHint = pickUiText(isEn, look.audioHint, look.audioHintEn);
                    const lookAvoid = pickUiText(isEn, look.avoidRules, look.avoidRulesEn);
                    const lookPromptBlock = pickUiText(
                      isEn,
                      look.directorPromptBlock,
                      look.directorPromptBlockEn
                    );
                    return (
                      <div
                        key={look.id}
                        className={`chamfer-card parallax-card flex flex-col justify-between overflow-hidden border ${
                          isSelected
                            ? "border-gold bg-gold/10 gold-border-glow"
                            : "border-stroke bg-panel hover:border-gold-border"
                        }`}
                      >
                        <div>
                          {/* 21:9 電影預覽圖（多層微視差縮放與浮層徽章） */}
                          <div
                            onClick={() => void handleToggleLook(look.id)}
                            className="relative aspect-[21/9] w-full overflow-hidden border-b border-stroke bg-obsidian cursor-pointer"
                          >
                            {look.previewUrl ? (
                              <img
                                src={look.previewUrl}
                                alt={lookTitle}
                                loading="lazy"
                                className="parallax-card-media h-full w-full object-cover"
                              />
                            ) : (
                              <div className="parallax-card-media flex h-full w-full">
                                {look.colorPalette.hexSwatches.slice(0, 3).map((hex, i) => (
                                  <div
                                    key={i}
                                    className="flex-1 h-full"
                                    style={{ backgroundColor: hex }}
                                  />
                                ))}
                              </div>
                            )}

                            <div className="parallax-card-float absolute top-2 left-2 flex items-center gap-1">
                              {isSelected && (
                                <span className="inline-flex items-center gap-1 rounded-sm bg-[#B3924D] px-2 py-0.5 text-[10px] font-bold text-[#0A0A0C]">
                                  <Lock className="h-2.5 w-2.5" />
                                  {t("已鎖定基準", "Locked")}
                                </span>
                              )}
                              {look.isCustom && (
                                <span className="rounded-sm border border-white/35 bg-black/80 px-1.5 py-0.5 font-mono-tech text-[10px] text-[#F3F3F4]">
                                  CUSTOM
                                </span>
                              )}
                            </div>

                            {/* 右上角渲染媒介徽章（實拍 / 2D 動漫 / 3D 動畫） */}
                            <div className="parallax-card-float absolute top-2 right-2">
                              {(() => {
                                const m = MEDIUM_BADGE_MAP[look.mediumType ?? "live_action"];
                                return (
                                  <span
                                    className={`px-1.5 py-0.5 font-mono-tech text-[9.5px] ${m.className}`}
                                  >
                                    {t(m.labelZh, m.labelEn)}
                                  </span>
                                );
                              })()}
                            </div>
                          </div>

                          {/* 3 色母色卡色條（65% / 25% / 10%） */}
                          <div className="flex h-2 w-full border-b border-stroke">
                            {look.colorPalette.hexSwatches.slice(0, 3).map((hex, idx) => (
                              <div
                                key={idx}
                                title={paletteTitles[idx]}
                                style={{
                                  backgroundColor: hex,
                                  flexGrow: idx === 0 ? 65 : idx === 1 ? 25 : 10,
                                }}
                              />
                            ))}
                          </div>

                          {/* 文字規格區 */}
                          <div className="p-3 space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-bold text-sm text-ink truncate">
                                  {lookTitle}
                                </div>
                                {!isEn && look.enName && look.enName !== look.name && (
                                  <div className="font-mono-tech text-[10px] text-zinc-400 truncate">
                                    {look.enName}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="font-mono-tech text-[10px] text-gold truncate">
                              {t("底片：", "Stock: ")}
                              {lookFilmStock}
                            </div>

                            {lookSubtitle && (
                              <p className="text-[11px] text-zinc-300 leading-relaxed line-clamp-2">
                                {lookSubtitle}
                              </p>
                            )}

                            {lookLighting && (
                              <p className="text-[10px] text-zinc-400 leading-relaxed line-clamp-2 border-t border-stroke/60 pt-1.5">
                                {t("光影：", "Lighting: ")}
                                {lookLighting}
                              </p>
                            )}

                            {(lookTexture || lookAudioHint || lookAvoid) && (
                              <div
                                className="space-y-0.5 text-[9.5px] text-zinc-500 border-t border-stroke/40 pt-1"
                                title={lookPromptBlock || undefined}
                              >
                                {lookTexture && (
                                  <div className="truncate">
                                    <span className="text-zinc-400 font-semibold">
                                      {t("材質：", "Texture: ")}
                                    </span>
                                    {lookTexture}
                                  </div>
                                )}
                                {lookAudioHint && (
                                  <div className="truncate">
                                    <span className="text-zinc-400 font-semibold">
                                      {t("音場：", "Audio: ")}
                                    </span>
                                    {lookAudioHint}
                                  </div>
                                )}
                                {lookAvoid && (
                                  <div className="truncate">
                                    <span className="text-zinc-400 font-semibold">
                                      {t("避坑：", "Avoid: ")}
                                    </span>
                                    {lookAvoid}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* 卡片底部操作列 */}
                        <div className="flex items-center justify-between gap-2 border-t border-stroke/80 bg-obsidian/60 px-3 py-2">
                          {isConfirmingDel ? (
                            <div className="flex w-full items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-signal-bright">
                                {t("確定刪除此自訂風格？", "Delete this custom style?")}
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="chamfer-sm border border-stroke px-2 py-1 text-zinc-300"
                                >
                                  {t("取消", "Cancel")}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    setBusy(true);
                                    try {
                                      await deleteCustomFilmLook(look.id);
                                      setConfirmDeleteId(null);
                                    } finally {
                                      setBusy(false);
                                    }
                                  }}
                                  className="chamfer-sm bg-signal px-2.5 py-1 font-bold text-white"
                                >
                                  {t("刪除", "Delete")}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleToggleLook(look.id)}
                                className={`chamfer-sm flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-bold transition-colors ${
                                  isSelected
                                    ? "bg-gold text-obsidian hover:bg-gold-light"
                                    : "border border-gold-border bg-gold/10 text-gold hover:bg-gold/20"
                                }`}
                              >
                                {isSelected ? (
                                  <>
                                    <Check className="h-3.5 w-3.5" />
                                    {t("已鎖定（點擊取消）", "Locked (Click to Unlock)")}
                                  </>
                                ) : (
                                  <>
                                    <Lock className="h-3 w-3" />
                                    {t("鎖定此風格", "Lock Style")}
                                  </>
                                )}
                              </button>

                              {look.isCustom && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(look.id)}
                                  title={t("刪除此自訂風格", "Delete custom style")}
                                  className="chamfer-sm border border-stroke bg-panel p-1.5 text-zinc-400 hover:border-signal hover:text-signal-bright transition-colors"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* === 分頁 2：鏡頭運鏡語言（32 套動態軌跡預覽＋體感篩選＋導演組合包） === */}
          {tab === "cameras" && (
            <>
              {/* 一鍵套用導演運鏡組合包（解決不知道怎麼配鏡頭的痛點） */}
              <div className="chamfer-card border border-gold-border/60 bg-obsidian/70 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 font-bold text-gold">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>
                      {t(
                        "新手／導演一鍵運鏡組合包（直接鎖定整套連貫鏡頭語法）",
                        "One-Click Director Camera Packs (Lock a Cohesive Set)"
                      )}
                    </span>
                  </div>
                  <span className="font-mono-tech text-[11px] text-gold">
                    {t(
                      `已選 ${lockedCameraIds.length} / ${MAX_LOCKED_CAMERAS} 種主力運鏡`,
                      `Locked ${lockedCameraIds.length} / ${MAX_LOCKED_CAMERAS} motions`
                    )}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {DIRECTOR_CAMERA_COMBOS.map((combo) => {
                    const isExactMatch =
                      combo.cameraIds.length === lockedCameraIds.length &&
                      combo.cameraIds.every((id) => lockedCameraIds.includes(id));
                    return (
                      <button
                        key={combo.id}
                        type="button"
                        disabled={busy}
                        onClick={() => void handleApplyCameraCombo(combo)}
                        className={`chamfer-sm border p-2 text-left transition-colors disabled:opacity-40 ${
                          isExactMatch
                            ? "border-gold bg-gold/20 text-gold-light"
                            : "border-stroke bg-panel hover:border-gold-border"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-xs text-ink">
                            {t(combo.titleZh, combo.titleEn)}
                          </span>
                          <span className="font-mono-tech text-[9px] text-gold">
                            {combo.cameraIds.length} {t("鏡", "cams")}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-zinc-400 line-clamp-1">
                          {t(combo.subtitleZh, combo.subtitleEn)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 6 大運鏡分類 + 搜尋列 */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {CAMERA_CATEGORY_FILTERS.map((cat) => {
                    const count =
                      cat.id === "all"
                        ? allCameras.length
                        : allCameras.filter((c) => c.category === cat.id).length;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setCameraCategory(cat.id)}
                        className={`chamfer-sm border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                          cameraCategory === cat.id
                            ? "border-gold bg-gold text-obsidian"
                            : "border-stroke bg-panel text-zinc-300 hover:border-gold-border hover:text-gold"
                        }`}
                      >
                        {t(cat.labelZh, cat.labelEn)}
                        <span className="ml-1 font-mono-tech text-[10px] opacity-75">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="relative w-full lg:w-64 shrink-0">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    value={cameraQuery}
                    onChange={(e) => setCameraQuery(e.target.value)}
                    placeholder={t(
                      "搜尋運鏡、體感、拍點或焦段 (如 85mm、對峙)",
                      "Search motion, mood, beat, or lens (e.g. 85mm, POV)"
                    )}
                    className="w-full border border-stroke bg-obsidian pl-8 pr-7 py-1.5 text-base sm:text-xs text-ink placeholder:text-zinc-500 focus:border-gold focus:outline-none"
                  />
                  {cameraQuery && (
                    <button
                      type="button"
                      onClick={() => setCameraQuery("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-ink"
                      title={t("清除搜尋", "Clear search")}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* 依「想拍的情緒體感 / 劇情拍點」快篩（抓不緊鏡頭感覺時直接按體感挑！） */}
              <div className="flex flex-wrap items-center gap-1.5 border-y border-stroke/70 py-2">
                <span className="text-[11px] font-semibold text-zinc-400 mr-1">
                  {t("依情緒體感快篩：", "Filter by Mood:")}
                </span>
                {CAMERA_MOOD_FILTERS.map((mood) => (
                  <button
                    key={mood.id}
                    type="button"
                    onClick={() => setCameraMood(mood.id)}
                    className={`chamfer-sm border px-2 py-0.5 text-[11px] transition-colors ${
                      cameraMood === mood.id
                        ? "border-gold bg-gold/15 font-bold text-gold"
                        : "border-stroke bg-obsidian text-zinc-400 hover:border-gold-border hover:text-gold"
                    }`}
                  >
                    {t(mood.labelZh, mood.labelEn)}
                  </button>
                ))}
                <span className="ml-auto font-mono-tech text-[10px] text-zinc-500">
                  {t(
                    `符合 ${filteredCameras.length} / ${allCameras.length} 種`,
                    `Matching ${filteredCameras.length} / ${allCameras.length}`
                  )}
                </span>
              </div>

              {filteredCameras.length === 0 ? (
                <div className="chamfer-card border border-dashed border-stroke py-12 text-center space-y-2">
                  <div className="text-sm font-semibold text-zinc-300">
                    {t("找不到符合條件的運鏡預設", "No camera motion presets match your filters")}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCameraCategory("all");
                      setCameraMood("all");
                      setCameraQuery("");
                    }}
                    className="chamfer-sm border border-gold-border bg-gold/10 px-3 py-1.5 text-xs font-semibold text-gold hover:bg-gold hover:text-obsidian"
                  >
                    {t("重設全部篩選條件", "Reset All Filters")}
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {filteredCameras.map((cam) => {
                    const isSelected = lockedCameraIds.includes(cam.id);
                    const isCopied = copiedCamId === cam.id;
                    const camTitle = pickUiText(isEn, cam.name, cam.enName);
                    const camFeeling = pickUiText(isEn, cam.feelingEffect, cam.feelingEffectEn);
                    const camShotSize = pickUiText(isEn, cam.shotSizeHint, cam.shotSizeHintEn);
                    const camSummary = pickUiText(isEn, cam.summary, cam.summaryEn);
                    const camWhenToUse = pickUiText(isEn, cam.whenToUse, cam.whenToUseEn);
                    const camBlockingTip = pickUiText(isEn, cam.blockingTip, cam.blockingTipEn);
                    const camMoodTags = pickUiList(isEn, cam.moodTags, cam.moodTagsEn);
                    return (
                      <div
                        key={cam.id}
                        role="button"
                        tabIndex={0}
                        aria-pressed={isSelected}
                        onClick={() => {
                          if (!busy) void handleToggleCamera(cam.id);
                        }}
                        onKeyDown={(e) => {
                          if ((e.key === "Enter" || e.key === " ") && !busy) {
                            e.preventDefault();
                            void handleToggleCamera(cam.id);
                          }
                        }}
                        className={`chamfer-card parallax-card flex flex-col justify-between overflow-hidden border text-left cursor-pointer select-none ${
                          isSelected
                            ? "border-gold bg-gold/10 gold-border-glow"
                            : "border-stroke bg-panel hover:border-gold-border"
                        }`}
                      >
                        <div className="w-full">
                          <CameraMotionPreview motionType={cam.motionType} active={isSelected} />

                          <div className="p-3 space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-bold text-sm text-ink truncate">
                                  {camTitle}
                                </div>
                                {!isEn && cam.enName && cam.enName !== cam.name && (
                                  <div className="font-mono-tech text-[10px] text-zinc-400 truncate">
                                    {cam.enName}
                                  </div>
                                )}
                              </div>
                              <span className="shrink-0 border border-gold-border bg-obsidian px-1.5 py-0.5 font-mono-tech text-[10px] text-gold">
                                {formatFocalLengthHint(cam.focalLengthHint, isEn)}
                              </span>
                            </div>

                            {/* 體感與景別核心導航（幫助導演直覺抓準感覺） */}
                            {(camFeeling || camShotSize || camMoodTags.length > 0) && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {camFeeling && (
                                  <span className="rounded-sm border border-gold-border/70 bg-gold/10 px-1.5 py-0.5 text-[10px] font-bold text-gold-light">
                                    {t("體感：", "Mood: ")}
                                    {camFeeling}
                                  </span>
                                )}
                                {camShotSize && (
                                  <span className="border border-stroke bg-obsidian px-1.5 py-0.5 text-[10px] text-zinc-300">
                                    {t("景別：", "Framing: ")}
                                    {camShotSize}
                                  </span>
                                )}
                                {camMoodTags.map((tag) => (
                                  <span
                                    key={tag}
                                    className="rounded-sm border border-stroke/80 bg-obsidian/80 px-1.5 py-0.5 text-[9.5px] text-zinc-400"
                                  >
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            )}

                            <p className="text-[11px] text-zinc-300 leading-relaxed">
                              {camSummary}
                            </p>

                            {camWhenToUse && (
                              <div className="border-l-2 border-gold bg-obsidian/70 px-2 py-1 text-[10px] text-zinc-200 leading-relaxed">
                                <span className="font-bold text-gold">
                                  {t("何時使用：", "When to use: ")}
                                </span>
                                {camWhenToUse}
                              </div>
                            )}

                            <div className="border-t border-stroke/70 pt-1.5 space-y-1 text-[10px] leading-relaxed">
                              {isEn && cam.enMovePrompt ? (
                                <div className="text-zinc-200">
                                  <span className="font-semibold text-gold">Motion Prompt: </span>
                                  {cam.enMovePrompt}
                                </div>
                              ) : (
                                <>
                                  <div className="text-zinc-300">
                                    <span className="font-semibold text-gold">
                                      {t("物理運鏡詞：", "Motion Prompt: ")}
                                    </span>
                                    {cam.physicalMovePrompt}
                                  </div>
                                  {cam.enMovePrompt && (
                                    <div className="font-mono-tech text-[9.5px] text-zinc-400">
                                      EN: {cam.enMovePrompt}
                                    </div>
                                  )}
                                </>
                              )}
                            </div>

                            {camBlockingTip && (
                              <div className="text-[10px] text-zinc-400 leading-relaxed">
                                <span className="font-semibold text-zinc-200">
                                  {t("調度防呆：", "Blocking Tip: ")}
                                </span>
                                {camBlockingTip}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex w-full items-center justify-between gap-2 border-t border-stroke/80 bg-obsidian/60 px-3 py-2 text-[11px] font-bold">
                          <span className={`whitespace-nowrap ${isSelected ? "text-gold" : "text-zinc-400"}`}>
                            {isSelected ? t("✓ 已鎖定", "✓ Locked") : t("點擊加入主力運鏡", "Click to lock")}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => void handleCopyCameraPrompt(e, cam)}
                              title={t(
                                "複製中英雙語運鏡詞，可直接貼入生片提示詞",
                                "Copy bilingual motion prompt for video generation"
                              )}
                              className="chamfer-sm inline-flex items-center gap-1 border border-stroke bg-panel px-2 py-0.5 text-[10px] font-semibold text-zinc-300 hover:border-gold-border hover:text-gold transition-colors"
                            >
                              {isCopied ? (
                                <>
                                  <Check className="h-3 w-3 text-gold" />
                                  <span className="text-gold">{t("已複製", "Copied")}</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  <span>{t("複製中英詞", "Copy ZH+EN")}</span>
                                </>
                              )}
                            </button>
                            <span className="hidden xl:inline font-mono-tech text-[9px] text-zinc-500">
                              {cam.recommendedEngines.slice(0, 2).join("/")}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* === 分頁 3：+ 自訂風格 ＆ 導演補充 === */}
          {tab === "custom" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* 左側 7 欄：建立自訂電影視覺風格 */}
              <form
                onSubmit={(e) => void handleSaveCustomLook(e)}
                className="chamfer-card lg:col-span-7 border border-gold-border/70 bg-panel p-4 space-y-3.5"
              >
                <div className="flex items-center justify-between border-b border-stroke pb-2.5">
                  <span className="text-sm font-bold text-gold">
                    {t(
                      "+ 建立自訂電影視覺風格（存入本專案並立即鎖定）",
                      "+ Create Custom Visual Style (Save & Lock to Project)"
                    )}
                  </span>
                </div>

                {/* 參考劇照上傳或從專案挑選 */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-zinc-300">
                      {t("參考劇照預覽（選填・21:9 展示）", "Reference Still Preview (Optional · 21:9)")}
                    </span>
                    <label className="chamfer-sm inline-flex cursor-pointer items-center gap-1.5 border border-gold-border bg-gold/15 px-2.5 py-1 text-[11px] font-semibold text-gold hover:bg-gold/25">
                      {uploadingRef ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" />
                      )}
                      {uploadingRef
                        ? t("上傳中...", "Uploading...")
                        : t("上傳參考劇照", "Upload Reference Still")}
                      <input
                        type="file"
                        accept="image/*"
                        disabled={uploadingRef || !currentProjectId}
                        onChange={(e) => void handleUploadStyleStill(e)}
                        className="hidden"
                      />
                    </label>
                  </div>

                  <div className="relative aspect-[21/9] w-full overflow-hidden border border-stroke bg-obsidian">
                    {customPreviewUrl ? (
                      <>
                        <img
                          src={customPreviewUrl}
                          alt={t("自訂風格預覽", "Custom style preview")}
                          className="h-full w-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => setCustomPreviewUrl("")}
                          className="chamfer-sm absolute top-2 right-2 border border-signal bg-black/80 px-2 py-0.5 text-[10px] text-signal-bright"
                        >
                          {t("清除圖片", "Remove Image")}
                        </button>
                      </>
                    ) : (
                      <div className="flex h-full w-full items-center justify-center gap-2 text-zinc-500">
                        <ImageIcon className="h-5 w-5" />
                        <span>
                          {t(
                            "可上傳劇照、下方選專案素材，或直接用三色母色卡呈現",
                            "Upload a still, pick a project asset below, or rely on the 3-color palette"
                          )}
                        </span>
                      </div>
                    )}
                  </div>

                  {imageAssets.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px] text-zinc-400">
                        {t("或從本專案已註冊圖片挑選", "Or pick from registered project images")} (
                        {imageAssets.length})
                      </div>
                      <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                        {imageAssets.slice(0, 16).map((asset) => {
                          const picked = customPreviewUrl === asset.httpUrl;
                          return (
                            <button
                              key={asset.assetId}
                              type="button"
                              onClick={() => setCustomPreviewUrl(asset.httpUrl)}
                              className={`shrink-0 border p-0.5 transition-colors ${
                                picked ? "border-gold bg-gold/20" : "border-stroke bg-obsidian"
                              }`}
                              title={asset.label}
                            >
                              <img
                                src={asset.httpUrl}
                                alt={asset.label}
                                className="h-10 w-16 object-cover"
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-300">
                      {t("風格名稱 *", "Style Name *")}
                    </span>
                    <input
                      required
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder={t("例：銀鹽雨夜古廟 500T", "e.g. Silver Rain Temple 500T")}
                      className="w-full border border-stroke bg-obsidian px-2.5 py-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-300">
                      {t("英文名稱（選填）", "English Name (Optional)")}
                    </span>
                    <input
                      value={customEnName}
                      onChange={(e) => setCustomEnName(e.target.value)}
                      placeholder={t("例：Silver Rain Temple", "e.g. Silver Rain Temple")}
                      className="w-full border border-stroke bg-obsidian px-2.5 py-2 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                </div>

                {/* 渲染媒介選擇器（實拍 / 2D 動漫 / 3D 風格化動畫） */}
                <div className="space-y-1.5">
                  <span className="text-[11px] text-zinc-300">
                    {t(
                      "渲染媒介類型（決定 AI 編導引擎採用實拍或動漫渲染規則）",
                      "Rendering Medium (guides AI prompt rules for live-action vs. animation)"
                    )}
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: "live_action", label: t("真人實拍電影", "Live-Action") },
                        { id: "anime_2d", label: t("2D 動漫／國風", "2D Anime") },
                        { id: "stylized_3d", label: t("3D 風格化動畫", "3D Stylized") },
                      ] as Array<{ id: FilmLookMediumType; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setCustomMediumType(opt.id)}
                        className={`chamfer-sm border py-1.5 text-[11px] font-semibold transition-colors ${
                          customMediumType === opt.id
                            ? "border-gold bg-gold text-obsidian"
                            : "border-stroke bg-obsidian text-zinc-300 hover:border-gold-border hover:text-gold"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-300">
                      {t("底片／渲染規格", "Film Stock / Render Spec")}
                    </span>
                    <input
                      value={customFilmStock}
                      onChange={(e) => setCustomFilmStock(e.target.value)}
                      placeholder={t(
                        "Kodak Vision3 500T 變形寬銀幕",
                        "Kodak Vision3 500T Anamorphic"
                      )}
                      className="w-full border border-stroke bg-obsidian px-2.5 py-2 font-mono-tech text-base sm:text-xs text-ink placeholder:text-zinc-500 focus:border-gold focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-300">
                      {t("副標一句摘要", "One-Line Subtitle")}
                    </span>
                    <input
                      value={customSubtitle}
                      onChange={(e) => setCustomSubtitle(e.target.value)}
                      placeholder={t(
                        "例：冷霧漫射 × 單點殘燭 × 粗顆粒實拍",
                        "e.g. Cold mist × single candle × coarse film grain"
                      )}
                      className="w-full border border-stroke bg-obsidian px-2.5 py-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                </div>

                {/* 3 色母色卡色票 */}
                <div className="space-y-2 border border-stroke bg-obsidian/70 p-2.5">
                  <div className="text-[11px] font-semibold text-gold">
                    {t(
                      "母色卡 65% / 25% / 10%（時態隔離第 0 秒基準）",
                      "Master Palette 65% / 25% / 10% (Opening Frame Baseline)"
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        value={swatch1}
                        onChange={(e) => setSwatch1(e.target.value)}
                        className="h-8 w-8 shrink-0 cursor-pointer border border-stroke bg-transparent"
                      />
                      <input
                        value={primary65}
                        onChange={(e) => setPrimary65(e.target.value)}
                        placeholder={t("深沉暗部與低飽和主色 65%", "Deep dark dominant tone 65%")}
                        className="w-full border border-stroke bg-panel px-2 py-1.5 text-base sm:text-xs text-ink placeholder:text-zinc-500"
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        value={swatch2}
                        onChange={(e) => setSwatch2(e.target.value)}
                        className="h-8 w-8 shrink-0 cursor-pointer border border-stroke bg-transparent"
                      />
                      <input
                        value={secondary25}
                        onChange={(e) => setSecondary25(e.target.value)}
                        placeholder={t("質感牆面與環境中間調 25%", "Textured ambient mid-tone 25%")}
                        className="w-full border border-stroke bg-panel px-2 py-1.5 text-base sm:text-xs text-ink placeholder:text-zinc-500"
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        value={swatch3}
                        onChange={(e) => setSwatch3(e.target.value)}
                        className="h-8 w-8 shrink-0 cursor-pointer border border-stroke bg-transparent"
                      />
                      <input
                        value={baseAccent10}
                        onChange={(e) => setBaseAccent10(e.target.value)}
                        placeholder={t("單點暖金或微弱光源勾邊 10%", "Subtle warm rim accent 10%")}
                        className="w-full border border-stroke bg-panel px-2 py-1.5 text-base sm:text-xs text-ink placeholder:text-zinc-500"
                      />
                    </div>
                  </div>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-300">
                    {t("打光與空間方向", "Lighting & Spatial Direction")}
                  </span>
                  <input
                    value={customLighting}
                    onChange={(e) => setCustomLighting(e.target.value)}
                    placeholder={t(
                      "例：高位側逆冷月光為主，門縫單點暖黃低照度勾邊",
                      "e.g. High cold side-back moonlight with warm low-key doorway rim"
                    )}
                    className="w-full border border-stroke bg-obsidian px-2.5 py-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-300">
                    {t(
                      "導演影調指令（AI 編導引擎將自動注入提示詞）",
                      "Director Look Directive (Auto-injected by AI Pipeline)"
                    )}
                  </span>
                  <textarea
                    rows={3}
                    value={customPromptBlock}
                    onChange={(e) => setCustomPromptBlock(e.target.value)}
                    placeholder={t(
                      "用純攝影機肉眼可見的物理白話描述影調、材質、暗部層次與空氣感...",
                      "Describe concrete camera-visible tone, textures, shadow roll-off, and atmosphere..."
                    )}
                    className="w-full border border-stroke bg-obsidian p-2.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-300">
                    {t("避坑禁詞（選填）", "Avoid Rules (Optional)")}
                  </span>
                  <input
                    value={customAvoidRules}
                    onChange={(e) => setCustomAvoidRules(e.target.value)}
                    placeholder={t(
                      "例：禁止霓虹紫藍、禁止磨皮塑膠膚質、禁止全場平打亮",
                      "e.g. No neon cyan/magenta, no plastic smoothed skin, no flat lighting"
                    )}
                    className="w-full border border-stroke bg-obsidian px-2.5 py-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                  />
                </label>

                <button
                  type="submit"
                  disabled={busy || !customName.trim()}
                  className="chamfer-sm flex w-full items-center justify-center gap-1.5 bg-gold py-2.5 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 min-h-[44px] transition-colors"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  {t("儲存自訂風格並立即鎖定", "Save & Lock Custom Style")}
                </button>
              </form>

              {/* 右側 5 欄：額外導演視覺備註（customDirectorNote） */}
              <div className="chamfer-card lg:col-span-5 flex flex-col justify-between border border-stroke bg-panel p-4 space-y-3">
                <div className="space-y-3">
                  <div className="border-b border-stroke pb-2.5">
                    <div className="text-sm font-bold text-ink">
                      {t(
                        "額外導演視覺備註（全專案疊加）",
                        "Extra Director Visual Notes (Project-Wide)"
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-400 leading-relaxed">
                      {t(
                        "除了上方選定的電影風格與鏡頭語言外，您可寫入針對本專案的專屬視覺備忘（例如固定服化細節、天候連戲規則或禁忌構圖），AI 編導引擎在每個階段皆會自動參照。",
                        "Add project-specific notes on top of the locked style and camera presets (wardrobe continuity, weather rules, forbidden framing). AI directors follow these at every stage."
                      )}
                    </p>
                  </div>

                  <label className="block space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-zinc-300 font-semibold">
                        {t("導演視覺補充", "Director Visual Notes")}
                      </span>
                      <span className="font-mono-tech text-zinc-400">
                        {directorNote.length} / 800
                      </span>
                    </div>
                    <textarea
                      rows={9}
                      maxLength={800}
                      value={directorNote}
                      onChange={(e) => setDirectorNote(e.target.value)}
                      placeholder={t(
                        "例如：本集所有室內戲維持潮濕反光青磚地面，人物多採 60° 側臉或背影切入，絕不拍 85mm 僵硬正臉特寫；夜戲尾鏡統一保留平緩冷風細碎沙沙聲...",
                        "e.g. Keep wet reflective slate floors in interiors; favor 60° profile or back-view entrances instead of frontal 85mm close-ups; end night scenes with calm wind rustling..."
                      )}
                      className="w-full border border-stroke bg-obsidian p-3 text-base sm:text-xs leading-relaxed text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                </div>

                <div className="space-y-2 pt-2 border-t border-stroke">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSaveDirectorNote()}
                    className="chamfer-sm flex w-full items-center justify-center gap-1.5 border border-gold-border bg-gold/15 py-2.5 text-xs font-bold text-gold-light hover:bg-gold/25 disabled:opacity-40 min-h-[44px] transition-colors"
                  >
                    {busy ? (
                      <Loader2 className="h-4 w-4 animate-spin text-gold" />
                    ) : (
                      <Save className="h-4 w-4 text-gold" />
                    )}
                    {t("儲存導演視覺備註", "Save Director Notes")}
                  </button>
                  <div className="text-[10px] text-zinc-500 text-center">
                    {t(
                      "變更將即時寫入專案設定並同步給外部 MCP 與雙引擎",
                      "Saved directly to project settings and synced to MCP & render engines"
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
