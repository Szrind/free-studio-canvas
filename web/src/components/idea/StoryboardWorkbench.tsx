import React from "react";
import {
  IDEA_STAGE_CHAR_LIMITS,
  inferCameraStyleId,
  type AgentEngineId,
  type CameraMotionType,
  type CameraStyleCategory,
  type CameraStylePreset,
  type IdeaPlatform,
  type IdeaVideoEngine,
  type StoryboardClip,
  type StoryboardShot,
} from "@studio/shared";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clapperboard,
  Edit3,
  FolderOpen,
  Image as ImageIcon,
  Lock,
  LockOpen,
  MessageSquarePlus,
  PanelLeft,
  Plus,
  Save,
  Scissors,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { api, ApiError } from "../../api";
import { formatFocalLengthHint, useI18n } from "../../i18n";
import { useIdeaStore } from "../../ideaStore";
import { useStudioStore } from "../../store";
import { CameraMotionPreview } from "../CameraMotionPreview";
import { AgentDispatchDock } from "./AgentDispatchDock";
import { RevisionDiffOverlay } from "./RevisionDiffOverlay";
import { StoryboardKeyframeWall } from "./StoryboardKeyframeWall";
import { STORYBOARD_TACTICAL_CHIPS } from "./tacticalChips";

interface StoryboardWorkbenchProps {
  projectId: string;
}

const ENGINE_OPTIONS: Array<{ value: IdeaVideoEngine; label: string; labelEn: string }> = [
  { value: "happywan", label: "★ HappyWan 主力", labelEn: "★ HappyWan (Primary)" },
  {
    value: "seedance_2_5_flash",
    label: "Seedance 2.5 Flash 微表情",
    labelEn: "Seedance 2.5 Flash (Micro-expr)",
  },
  {
    value: "seedance_2_5_std",
    label: "Seedance 2.5 標準版",
    labelEn: "Seedance 2.5 Standard",
  },
  { value: "wan_3_0", label: "Wan 3.0 寫實備案", labelEn: "Wan 3.0 (Photoreal Backup)" },
];

export function StoryboardWorkbench({ projectId }: StoryboardWorkbenchProps) {
  const {
    bundle,
    scriptsFiles,
    inputDrafts,
    shotComments,
    globalComments,
    activeClipFilter,
    storyboardViewMode,
    focusedShotId,
    activeRunsByStage,
    setInputDraft,
    setShotComment,
    setGlobalComment,
    setActiveClipFilter,
    setStoryboardViewMode,
    setFocusedShotId,
    setActiveStage,
    refreshCurrentBundle,
    trackRun,
  } = useIdeaStore();
  const { styleLibrary, activeStyle, pushToast } = useStudioStore();
  const { t, isEn } = useI18n();

  const getCamName = (cam: CameraStylePreset | undefined, fallback = "") =>
    cam ? (isEn && cam.enName ? cam.enName : cam.name) : fallback;
  const getCamFeeling = (cam: CameraStylePreset | undefined) =>
    cam ? (isEn && cam.feelingEffectEn ? cam.feelingEffectEn : cam.feelingEffect) : "";
  const getCamShotSize = (cam: CameraStylePreset | undefined) =>
    cam ? (isEn && cam.shotSizeHintEn ? cam.shotSizeHintEn : cam.shotSizeHint) : "";
  const getCamMovePrompt = (cam: CameraStylePreset | undefined) =>
    cam ? (isEn && cam.enMovePrompt ? cam.enMovePrompt : cam.physicalMovePrompt) : "";

  const meta = bundle?.meta;
  const ideaId = meta?.ideaId || "";
  const sbVer = bundle?.stages.storyboard;
  const scriptVer = bundle?.stages.script;
  const pendingProposal = bundle?.pendingProposal;
  const storyboard = sbVer?.data;

  const [genPanelOpen, setGenPanelOpen] = React.useState(!sbVer);
  const [inputSource, setInputSource] = React.useState<"upstream" | "paste" | "file">(
    scriptVer ? "upstream" : "paste"
  );
  const [selectedFile, setSelectedFile] = React.useState("");
  const [bibleOpen, setBibleOpen] = React.useState(false);
  const [scriptDrawerOpen, setScriptDrawerOpen] = React.useState(false);
  const [filter, setFilter] = React.useState<
    "all" | "commented" | "unlocked" | "locked" | "risk"
  >("all");
  const [expandedShotId, setExpandedShotId] = React.useState<string | null>(null);
  const [commentOpenShotId, setCommentOpenShotId] = React.useState<string | null>(null);
  const [editingShotId, setEditingShotId] = React.useState<string | null>(null);
  const [shotDraft, setShotDraft] = React.useState<Partial<StoryboardShot>>({});
  const [allowAdjacent, setAllowAdjacent] = React.useState(true);
  const [triageIdx, setTriageIdx] = React.useState(0);
  const [saving, setSaving] = React.useState(false);
  const [mutatingClip, setMutatingClip] = React.useState(false);
  const [expandedCamPickerKey, setExpandedCamPickerKey] = React.useState<string | null>(null);
  const [camPickerCategory, setCamPickerCategory] = React.useState<"all" | CameraStyleCategory>("all");
  const [camPickerQuery, setCamPickerQuery] = React.useState("");

  // Phase 4B：桌機 36%/64% 分欄精修與審片室跳轉高亮
  const [splitLeftTab, setSplitLeftTab] = React.useState<"nav" | "script">("nav");
  const [selectedSplitShotId, setSelectedSplitShotId] = React.useState<string | null>(null);
  const [splitDraft, setSplitDraft] = React.useState<Partial<StoryboardShot>>({});
  const [splitDirty, setSplitDirty] = React.useState(false);
  const [highlightedShotId, setHighlightedShotId] = React.useState<string | null>(null);

  // Phase 5：文字分鏡精修 ↔ 視覺首幀牆雙視圖切換
  const [workbenchMode, setWorkbenchMode] = React.useState<"text" | "keyframes">("text");

  const keyframeCount = React.useMemo(() => {
    if (!storyboard) return 0;
    return storyboard.shots.filter((s) => (s.keyframes?.length ?? 0) > 0).length;
  }, [storyboard]);

  React.useEffect(() => {
    setGenPanelOpen(!sbVer);
  }, [ideaId, Boolean(sbVer)]);

  // 彙整目前演變單所有待送出點評
  const activeShotComments = React.useMemo(() => {
    const map: Record<string, string> = {};
    if (!storyboard || !ideaId) return map;
    for (const s of storyboard.shots) {
      const val = shotComments[`${ideaId}:${s.shotId}`]?.trim();
      if (val && s.approvalStatus !== "approved_locked") {
        map[s.shotId] = val;
      }
    }
    return map;
  }, [storyboard, ideaId, shotComments]);

  const filteredShots = React.useMemo(() => {
    if (!storyboard) return [];
    return storyboard.shots.filter((s) => {
      if (activeClipFilter !== "ALL" && s.clipId !== activeClipFilter) return false;
      if (filter === "commented") return Boolean(activeShotComments[s.shotId]);
      if (filter === "locked") return s.approvalStatus === "approved_locked";
      if (filter === "unlocked") return s.approvalStatus !== "approved_locked";
      if (filter === "risk") return s.riskFlags.length > 0;
      return true;
    });
  }, [storyboard, activeClipFilter, filter, activeShotComments]);

  // 專案已鎖定運鏡置頂，其餘依預設順序排列供單鏡一鍵速套
  const orderedCameraStyles = React.useMemo(() => {
    const all = styleLibrary?.cameraStyles ?? [];
    const lockedIds = new Set(activeStyle?.profile.cameraStyleIds ?? []);
    return [...all].sort((a, b) => {
      const aL = lockedIds.has(a.id) ? 0 : 1;
      const bL = lockedIds.has(b.id) ? 0 : 1;
      return aL - bL;
    });
  }, [styleLibrary, activeStyle]);

  const lockedCameraIdSet = React.useMemo(
    () => new Set(activeStyle?.profile.cameraStyleIds ?? []),
    [activeStyle]
  );

  // 確保分欄模式下永遠有合法的選中鏡次（優先配合目前 Clip 與狀態篩選）
  const activeSplitShot = React.useMemo(() => {
    if (!storyboard || storyboard.shots.length === 0) return null;
    if (selectedSplitShotId) {
      const inFiltered = filteredShots.find((s) => s.shotId === selectedSplitShotId);
      if (inFiltered) return inFiltered;
    }
    if (filteredShots.length > 0) return filteredShots[0];
    if (selectedSplitShotId) {
      const inAll = storyboard.shots.find((s) => s.shotId === selectedSplitShotId);
      if (inAll) return inAll;
    }
    return storyboard.shots[0] ?? null;
  }, [storyboard, selectedSplitShotId, filteredShots]);

  // 當分欄選中鏡次或其遠端版本更新時，同步表單草稿
  React.useEffect(() => {
    if (!activeSplitShot) return;
    setSelectedSplitShotId(activeSplitShot.shotId);
    setSplitDraft({ ...activeSplitShot });
    setSplitDirty(false);
  }, [activeSplitShot?.shotId, activeSplitShot?.shotVersion, activeSplitShot?.clipId]);

  // 監聽來自 21:9 審片室的 focusedShotId：自動展開、定位焦點、啟用香檳金高亮並清掉狀態
  React.useEffect(() => {
    if (!focusedShotId || !storyboard) return;
    const targetIdx = storyboard.shots.findIndex((s) => s.shotId === focusedShotId);
    if (targetIdx < 0) {
      setFocusedShotId(null);
      return;
    }
    setWorkbenchMode("text");
    setActiveClipFilter("ALL");
    setFilter("all");
    setExpandedShotId(focusedShotId);
    setCommentOpenShotId(focusedShotId);
    setSelectedSplitShotId(focusedShotId);
    setTriageIdx(targetIdx);
    setHighlightedShotId(focusedShotId);
    setFocusedShotId(null);
  }, [focusedShotId, storyboard, setActiveClipFilter, setFocusedShotId]);

  // 獨立管理捲動與香檳金高亮定時器（避免 setFocusedShotId(null) 觸發 cleanup 誤清 timer）
  React.useEffect(() => {
    if (!highlightedShotId) return;
    const targetId = highlightedShotId;
    const scrollTimer = window.setTimeout(() => {
      const candidates = document.querySelectorAll<HTMLElement>("[data-shot-id]");
      for (const el of Array.from(candidates)) {
        if (el.dataset.shotId === targetId) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          break;
        }
      }
    }, 100);

    const clearTimer = window.setTimeout(() => {
      setHighlightedShotId((cur) => (cur === targetId ? null : cur));
    }, 4500);

    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [highlightedShotId]);

  if (!meta) return null;

  const activeRun = activeRunsByStage.storyboard;
  const runningTargetSet = new Set(activeRun?.targetShotIds ?? []);

  const draftKey = `${ideaId}:storyboard`;
  const scriptInputText =
    inputSource === "upstream"
      ? scriptVer?.data.outputText || ""
      : inputDrafts[draftKey] ?? storyboard?.inputScriptText ?? "";
  const inputLen = scriptInputText.trim().length;
  const isOverHard = inputLen > IDEA_STAGE_CHAR_LIMITS.storyboard.hard;

  const globalComment = globalComments[ideaId] || "";
  const commentedCount = Object.keys(activeShotComments).length;
  const hasAnyCritique = commentedCount > 0 || globalComment.trim().length > 0;

  const isStale =
    Boolean(sbVer) &&
    Boolean(meta.currentVersions.script) &&
    Boolean(meta.derivedFromVersions.storyboard) &&
    (meta.currentVersions.script ?? 0) > (meta.derivedFromVersions.storyboard ?? 0);

  const lockedCount =
    storyboard?.shots.filter((s) => s.approvalStatus === "approved_locked").length ?? 0;
  const riskCount =
    storyboard?.shots.filter((s) => s.riskFlags.some((r) => r.severity === "error")).length ??
    0;
  const totalSec =
    storyboard?.clips.reduce((acc, c) => acc + c.targetDurationSec, 0) ?? 0;

  const handleLoadFile = async (filePath: string) => {
    setSelectedFile(filePath);
    if (!filePath) return;
    try {
      const res = await api.readScriptFileContent(projectId, filePath);
      setInputDraft(ideaId, "storyboard", res.content);
      setInputSource("file");
      pushToast(
        "success",
        t(
          `已載入劇本檔（${res.content.length} 字）`,
          `Loaded script file (${res.content.length} chars)`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleLock = async (shot: StoryboardShot) => {
    const nextStatus =
      shot.approvalStatus === "approved_locked" ? "draft" : "approved_locked";
    try {
      await api.patchIdeaStage(projectId, ideaId, "storyboard", {
        expectedIdeaRevision: meta.revision,
        summary:
          nextStatus === "approved_locked"
            ? t(`鎖定 ${shot.shotNumber}`, `Lock ${shot.shotNumber}`)
            : t(`解鎖 ${shot.shotNumber}`, `Unlock ${shot.shotNumber}`),
        storyboardPatch: {
          shotUpdates: [{ shotId: shot.shotId, patch: { approvalStatus: nextStatus } }],
        },
      });
      await refreshCurrentBundle(projectId);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleUnlockById = async (shotId: string, shotNumber: string) => {
    try {
      await api.patchIdeaStage(projectId, ideaId, "storyboard", {
        expectedIdeaRevision: meta.revision,
        summary: t(`解鎖 ${shotNumber}`, `Unlock ${shotNumber}`),
        storyboardPatch: {
          shotUpdates: [{ shotId, patch: { approvalStatus: "draft" } }],
        },
      });
      await refreshCurrentBundle(projectId);
      pushToast("info", t(`已解鎖 ${shotNumber}`, `Unlocked ${shotNumber}`));
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleUpdateClipRoute = async (
    clip: StoryboardClip,
    patch: { recommendedEngine?: IdeaVideoEngine; recommendedPlatform?: IdeaPlatform }
  ) => {
    try {
      await api.patchIdeaStage(projectId, ideaId, "storyboard", {
        expectedIdeaRevision: meta.revision,
        summary: t(`調整 ${clip.clipId} 路由設定`, `Update routing for ${clip.clipId}`),
        storyboardPatch: {
          clipUpdates: [{ clipId: clip.clipId, ...patch }],
        },
      });
      await refreshCurrentBundle(projectId);
      pushToast(
        "success",
        t(
          `已更新 ${clip.clipId} 目標引擎／平台`,
          `Updated engine/platform for ${clip.clipId}`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleMoveShotToClip = async (
    shot: StoryboardShot,
    targetClip: StoryboardClip
  ) => {
    if (shot.approvalStatus === "approved_locked" || mutatingClip) return;
    setMutatingClip(true);
    try {
      await api.patchIdeaStage(projectId, ideaId, "storyboard", {
        expectedIdeaRevision: meta.revision,
        summary: t(
          `將 ${shot.shotNumber} 搬移至 ${targetClip.clipId}`,
          `Move ${shot.shotNumber} to ${targetClip.clipId}`
        ),
        storyboardPatch: {
          shotUpdates: [{ shotId: shot.shotId, patch: { clipId: targetClip.clipId } }],
        },
      });
      await refreshCurrentBundle(projectId);
      pushToast(
        "success",
        t(
          `已將 ${shot.shotNumber} 移至 ${targetClip.clipId} 並重算時間碼`,
          `Moved ${shot.shotNumber} to ${targetClip.clipId} and recalculated timecodes`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setMutatingClip(false);
    }
  };

  const handleSplitShotToNewClip = async (
    shot: StoryboardShot,
    sourceClip: StoryboardClip
  ) => {
    if (shot.approvalStatus === "approved_locked" || mutatingClip) return;
    setMutatingClip(true);
    try {
      await api.patchIdeaStage(projectId, ideaId, "storyboard", {
        expectedIdeaRevision: meta.revision,
        summary: t(
          `將 ${shot.shotNumber} 拆出為獨立新 Clip`,
          `Split ${shot.shotNumber} into new clip`
        ),
        storyboardPatch: {
          addClip: {
            afterClipId: sourceClip.clipId,
            moveShotIds: [shot.shotId],
          },
        },
      });
      await refreshCurrentBundle(projectId);
      pushToast(
        "success",
        t(
          `已將 ${shot.shotNumber} 拆出為獨立新段落，可單獨調整引擎！`,
          `Split ${shot.shotNumber} into a new clip for independent engine routing!`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setMutatingClip(false);
    }
  };

  const handleDeleteEmptyClip = async (clip: StoryboardClip) => {
    if (mutatingClip) return;
    setMutatingClip(true);
    try {
      await api.patchIdeaStage(projectId, ideaId, "storyboard", {
        expectedIdeaRevision: meta.revision,
        summary: t(`移除空分段 ${clip.clipId}`, `Remove empty clip ${clip.clipId}`),
        storyboardPatch: {
          deleteClipId: clip.clipId,
        },
      });
      if (activeClipFilter === clip.clipId) {
        setActiveClipFilter("ALL");
      }
      await refreshCurrentBundle(projectId);
      pushToast("info", t(`已移除空分段 ${clip.clipId}`, `Removed empty clip ${clip.clipId}`));
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setMutatingClip(false);
    }
  };

  const handleSaveShotEdit = async (
    shot: StoryboardShot,
    draftSource: Partial<StoryboardShot> = shotDraft,
    closeInlineEditor = true
  ) => {
    setSaving(true);
    try {
      await api.patchIdeaStage(projectId, ideaId, "storyboard", {
        expectedIdeaRevision: meta.revision,
        summary: t(`手動微調 ${shot.shotNumber}`, `Manual edit ${shot.shotNumber}`),
        storyboardPatch: {
          shotUpdates: [
            {
              shotId: shot.shotId,
              patch: {
                durationSec: Number(draftSource.durationSec) || shot.durationSec,
                shotSize: draftSource.shotSize ?? shot.shotSize,
                cameraStyleId: draftSource.cameraStyleId ?? shot.cameraStyleId,
                cameraMoveSummary: draftSource.cameraMoveSummary ?? shot.cameraMoveSummary,
                openingFrame: draftSource.openingFrame ?? shot.openingFrame,
                mainAction: draftSource.mainAction ?? shot.mainAction,
                endState: draftSource.endState ?? shot.endState,
                soundHint: draftSource.soundHint ?? shot.soundHint,
                transitionNote: draftSource.transitionNote ?? shot.transitionNote,
                lightingBurst: draftSource.lightingBurst ?? shot.lightingBurst ?? "",
                assetCodes: draftSource.assetCodes ?? shot.assetCodes,
                controlTags: draftSource.controlTags ?? shot.controlTags,
              },
            },
          ],
        },
      });
      if (closeInlineEditor) {
        setEditingShotId(null);
      } else {
        setSplitDirty(false);
      }
      await refreshCurrentBundle(projectId);
      pushToast("success", t(`已儲存 ${shot.shotNumber} 變更`, `Saved changes for ${shot.shotNumber}`));
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleAddManualShot = async (clipId: string) => {
    try {
      await api.patchIdeaStage(projectId, ideaId, "storyboard", {
        expectedIdeaRevision: meta.revision,
        summary: t(`手動新增鏡次至 ${clipId}`, `Add manual shot to ${clipId}`),
        storyboardPatch: {
          addShot: {
            clipId,
            shot: {
              durationSec: 3,
              shotSize: t("中景", "Medium Shot"),
              openingFrame: t("（請補首幀）", "(Add opening frame)"),
            },
          },
        },
      });
      await refreshCurrentBundle(projectId);
      pushToast("success", t(`已於 ${clipId} 新增鏡次`, `Added shot to ${clipId}`));
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteShot = async (shot: StoryboardShot) => {
    try {
      await api.patchIdeaStage(projectId, ideaId, "storyboard", {
        expectedIdeaRevision: meta.revision,
        summary: t(`刪除 ${shot.shotNumber}`, `Delete ${shot.shotNumber}`),
        storyboardPatch: { deleteShotId: shot.shotId },
      });
      if (editingShotId === shot.shotId) setEditingShotId(null);
      if (selectedSplitShotId === shot.shotId) setSelectedSplitShotId(null);
      await refreshCurrentBundle(projectId);
      pushToast(
        "info",
        t(
          `已刪除 ${shot.shotNumber} 並自動重排鏡號與秒數`,
          `Deleted ${shot.shotNumber} and re-indexed shots & timecodes`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleDispatch = async (engine: AgentEngineId, model: string, profile: string) => {
    try {
      const shouldGenerateNew = !storyboard || (genPanelOpen && !hasAnyCritique);
      const res = shouldGenerateNew
        ? await api.submitIdeaRun(projectId, ideaId, {
            stage: "storyboard",
            kind: "generate",
            engine,
            model,
            profile,
            inputSource,
            inputFilePath: inputSource === "file" ? selectedFile : undefined,
            inputText: inputSource === "upstream" ? undefined : scriptInputText,
          })
        : await api.submitIdeaRun(projectId, ideaId, {
            stage: "storyboard",
            kind: "revise_storyboard",
            engine,
            model,
            profile,
            globalComment: globalComment.trim() || undefined,
            shotComments: activeShotComments,
            allowAdjacent,
          });
      trackRun(res.run);
      setGenPanelOpen(false);
      pushToast(
        "info",
        shouldGenerateNew
          ? t(
              `已派給 ${engine.toUpperCase()} 執行「劇本轉分鏡」`,
              `Dispatched to ${engine.toUpperCase()} for "Script → Board"`
            )
          : t(
              `已將 ${commentedCount} 則單鏡點評＋全域意見派給 ${engine.toUpperCase()} 修訂！`,
              `Dispatched ${commentedCount} shot note${commentedCount > 1 ? "s" : ""} + global notes to ${engine.toUpperCase()}!`
            )
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === "RUN_IN_PROGRESS") {
        const activeId = String(err.details?.activeRunId || "");
        if (activeId) {
          const existing = await api.getIdeaRun(projectId, ideaId, activeId);
          trackRun(existing.run);
          pushToast(
            "info",
            t(
              "已自動接管正在進行中的分鏡任務！",
              "Re-attached to the in-progress storyboard run!"
            )
          );
          return;
        }
      }
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const appendChipToShot = (shotId: string, chipText: string) => {
    const prev = shotComments[`${ideaId}:${shotId}`] || "";
    const joined = prev.trim() ? `${prev.trim()} ${chipText}` : chipText;
    setShotComment(ideaId, shotId, joined);
  };

  const resolveShotCameraCard = (
    shot: Pick<StoryboardShot, "cameraStyleId" | "cameraMoveSummary" | "shotSize" | "controlTags">
  ): {
    motionType: CameraMotionType;
    preset: CameraStylePreset | undefined;
    isAutoMatched: boolean;
  } => {
    const allCams = styleLibrary?.cameraStyles ?? [];
    if (shot.cameraStyleId) {
      return {
        motionType: shot.cameraStyleId,
        preset: allCams.find((c) => c.id === shot.cameraStyleId),
        isAutoMatched: false,
      };
    }
    const inferred = inferCameraStyleId(
      `${shot.cameraMoveSummary || ""} ${shot.shotSize || ""} ${(shot.controlTags || []).join(" ")}`
    );
    return {
      motionType: inferred.cameraStyleId,
      preset: allCams.find((c) => c.id === inferred.cameraStyleId),
      isAutoMatched: !inferred.matched,
    };
  };

  const buildCameraStyleAppliedFields = (
    cam: CameraStylePreset,
    baseControlTags: string[]
  ): { cameraStyleId: CameraMotionType; cameraMoveSummary: string; controlTags: string[] } => {
    // Keep canonical zh control tag & summary prefix for downstream prompt compilers and active matching
    const tag = `[運鏡:${cam.name}]`;
    const nextTags = baseControlTags.includes(tag)
      ? baseControlTags
      : [...baseControlTags, tag];
    return {
      cameraStyleId: cam.motionType,
      cameraMoveSummary: `${cam.name}：${cam.physicalMovePrompt}`,
      controlTags: nextTags,
    };
  };

  const handleQuickApplyCameraStyle = async (
    shot: StoryboardShot,
    cam: CameraStylePreset
  ) => {
    if (shot.approvalStatus === "approved_locked" || saving) return;
    const applied = buildCameraStyleAppliedFields(cam, shot.controlTags ?? []);
    const displayName = getCamName(cam, cam.name);
    setSaving(true);
    try {
      await api.patchIdeaStage(projectId, ideaId, "storyboard", {
        expectedIdeaRevision: meta.revision,
        summary: t(
          `${shot.shotNumber} 速套鏡頭語言「${cam.name}」`,
          `Apply camera style "${displayName}" to ${shot.shotNumber}`
        ),
        storyboardPatch: {
          shotUpdates: [
            {
              shotId: shot.shotId,
              patch: {
                cameraStyleId: applied.cameraStyleId,
                cameraMoveSummary: applied.cameraMoveSummary,
                controlTags: applied.controlTags,
              },
            },
          ],
        },
      });
      await refreshCurrentBundle(projectId);
      pushToast(
        "success",
        t(
          `已將「${cam.name}」套用至 ${shot.shotNumber} 運鏡與控場標籤！`,
          `Applied "${displayName}" to ${shot.shotNumber} camera & tags!`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const renderCameraQuickApplyBar = (
    pickerKey: string,
    currentMove: string,
    onPick: (cam: CameraStylePreset) => void,
    disabledFlag = false
  ) => {
    if (orderedCameraStyles.length === 0) return null;
    const isExpanded = expandedCamPickerKey === pickerKey;
    const pinnedCount = Math.max(8, lockedCameraIdSet.size + 5);
    const quickList = orderedCameraStyles.slice(0, pinnedCount);
    const q = camPickerQuery.trim().toLowerCase();
    const expandedList = orderedCameraStyles.filter((c) => {
      if (camPickerCategory !== "all" && c.category !== camPickerCategory) return false;
      if (q) {
        const hay = `${c.name} ${c.enName} ${c.feelingEffect ?? ""} ${c.feelingEffectEn ?? ""} ${c.whenToUse ?? ""} ${c.whenToUseEn ?? ""} ${c.focalLengthHint} ${c.physicalMovePrompt} ${c.enMovePrompt ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const catOptions: Array<{ id: "all" | CameraStyleCategory; label: string }> = [
      { id: "all", label: t("全部", "All") },
      { id: "push_pull", label: t("推拉", "Push/Pull") },
      { id: "pan_crane", label: t("平移升降", "Pan/Crane") },
      { id: "angle", label: t("角度", "Angle") },
      { id: "framing", label: t("構圖", "Framing") },
      { id: "tracking", label: t("跟拍環繞", "Track/Orbit") },
      { id: "optical", label: t("光學特寫", "Optical") },
    ];

    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-zinc-400">
          <div className="flex items-center gap-1">
            <Camera className="h-3 w-3 text-gold shrink-0" />
            <span>
              {t(
                "速套鏡頭語言（點擊即時寫入運鏡與控場標籤）：",
                "Quick-apply camera language (click to write move & tag):"
              )}
            </span>
          </div>
          <button
            type="button"
            disabled={disabledFlag}
            onClick={() => {
              setExpandedCamPickerKey(isExpanded ? null : pickerKey);
              setCamPickerCategory("all");
              setCamPickerQuery("");
            }}
            className="inline-flex items-center gap-0.5 chamfer-sm border border-gold-border/70 bg-obsidian px-1.5 py-0.5 font-mono-tech text-[10px] text-gold hover:bg-gold hover:text-obsidian disabled:opacity-40 transition-colors"
          >
            <span>
              {isExpanded
                ? t("收合運鏡庫", "Hide Library")
                : t(
                    `展開全部 ${orderedCameraStyles.length} 種運鏡`,
                    `All ${orderedCameraStyles.length} Camera Moves`
                  )}
            </span>
            {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </div>

        {/* 常駐精選橫列（★ 專案鎖定主力運鏡置頂） */}
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
          {quickList.map((cam) => {
            const isMatched = currentMove.startsWith(`${cam.name}：`);
            const isProjectLockedCam = lockedCameraIdSet.has(cam.id);
            const camName = getCamName(cam, cam.name);
            const camFeeling = getCamFeeling(cam);
            const camMove = getCamMovePrompt(cam);
            return (
              <button
                key={cam.id}
                type="button"
                disabled={disabledFlag}
                title={`${camName} (${formatFocalLengthHint(cam.focalLengthHint, isEn)})${camFeeling ? `${t("｜體感：", " | Feel: ")}${camFeeling}` : ""}\n${camMove}`}
                onClick={() => onPick(cam)}
                className={`shrink-0 chamfer-sm border px-2 py-1 text-[10px] font-medium transition-colors disabled:opacity-40 ${
                  isMatched
                    ? "border-gold bg-gold text-obsidian font-semibold"
                    : isProjectLockedCam
                    ? "border-gold-border bg-gold/10 text-gold hover:bg-gold hover:text-obsidian"
                    : "border-stroke bg-panel text-zinc-200 hover:border-gold-border hover:text-gold"
                }`}
              >
                {isProjectLockedCam ? "★ " : ""}
                {camName}
              </button>
            );
          })}
        </div>

        {/* 展開版：全部 32 種運鏡（含分類篩選、體感標籤與搜尋） */}
        {isExpanded && (
          <div className="chamfer-card border border-gold-border/80 bg-obsidian p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1">
                {catOptions.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCamPickerCategory(cat.id)}
                    className={`chamfer-sm border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                      camPickerCategory === cat.id
                        ? "border-gold bg-gold text-obsidian"
                        : "border-stroke bg-panel text-zinc-300 hover:border-gold-border hover:text-gold"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-48">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
                <input
                  value={camPickerQuery}
                  onChange={(e) => setCamPickerQuery(e.target.value)}
                  placeholder={t("搜體感／焦段／名稱...", "Search feel / lens / name...")}
                  className="w-full border border-stroke bg-panel pl-6 pr-2 py-1 text-base sm:text-[10px] text-ink focus:border-gold focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-60 overflow-y-auto pr-0.5">
              {expandedList.map((cam) => {
                const isMatched = currentMove.startsWith(`${cam.name}：`);
                const isProjectLockedCam = lockedCameraIdSet.has(cam.id);
                const camFeeling = getCamFeeling(cam);
                const camShotSize = getCamShotSize(cam);
                return (
                  <button
                    key={cam.id}
                    type="button"
                    disabled={disabledFlag}
                    onClick={() => {
                      onPick(cam);
                      setExpandedCamPickerKey(null);
                    }}
                    className={`chamfer-sm border p-2 text-left transition-colors disabled:opacity-40 ${
                      isMatched
                        ? "border-gold bg-gold/20"
                        : isProjectLockedCam
                        ? "border-gold-border/80 bg-panel hover:bg-gold/10"
                        : "border-stroke bg-panel hover:border-gold-border"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-bold text-[11px] text-ink truncate">
                        {isProjectLockedCam ? "★ " : ""}
                        {getCamName(cam, cam.name)}
                      </span>
                      <span className="shrink-0 font-mono-tech text-[9px] text-gold">
                        {formatFocalLengthHint(cam.focalLengthHint, isEn)}
                      </span>
                    </div>
                    {camFeeling && (
                      <div className="mt-0.5 text-[9.5px] font-semibold text-signal-bright">
                        {t("體感：", "Feel: ")}
                        {camFeeling}
                        {camShotSize ? ` · ${camShotSize}` : ""}
                      </div>
                    )}
                    <div className="mt-0.5 text-[10px] text-zinc-400 line-clamp-1">
                      {getCamMovePrompt(cam)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderCrossClipControls = (shot: StoryboardShot) => {
    if (!storyboard || shot.approvalStatus === "approved_locked") return null;
    const clipIdx = storyboard.clips.findIndex((c) => c.clipId === shot.clipId);
    if (clipIdx < 0) return null;
    const curClip = storyboard.clips[clipIdx];
    const prevClip = clipIdx > 0 ? storyboard.clips[clipIdx - 1] : null;
    const nextClip =
      clipIdx < storyboard.clips.length - 1 ? storyboard.clips[clipIdx + 1] : null;

    return (
      <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-stroke/80 text-[11px]">
        <span className="text-[10px] text-zinc-500">{t("跨段調整：", "Clip: ")}</span>
        {prevClip && (
          <button
            type="button"
            disabled={mutatingClip}
            onClick={() => void handleMoveShotToClip(shot, prevClip)}
            className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-2 py-1 font-mono-tech text-[10px] text-zinc-300 hover:border-gold-border hover:text-gold disabled:opacity-40 transition-colors"
            title={t(`搬移至上一段 ${prevClip.clipId}`, `Move to previous clip ${prevClip.clipId}`)}
          >
            <ArrowUp className="h-3 w-3" />
            {t(`移至上段 (${prevClip.clipId})`, `Move ↑ (${prevClip.clipId})`)}
          </button>
        )}
        {nextClip && (
          <button
            type="button"
            disabled={mutatingClip}
            onClick={() => void handleMoveShotToClip(shot, nextClip)}
            className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-2 py-1 font-mono-tech text-[10px] text-zinc-300 hover:border-gold-border hover:text-gold disabled:opacity-40 transition-colors"
            title={t(`搬移至下一段 ${nextClip.clipId}`, `Move to next clip ${nextClip.clipId}`)}
          >
            <ArrowDown className="h-3 w-3" />
            {t(`移至下段 (${nextClip.clipId})`, `Move ↓ (${nextClip.clipId})`)}
          </button>
        )}
        <button
          type="button"
          disabled={mutatingClip}
          onClick={() => void handleSplitShotToNewClip(shot, curClip)}
          className="inline-flex items-center gap-1 chamfer-sm border border-gold-border bg-gold/10 px-2 py-1 text-[10px] font-medium text-gold hover:bg-gold hover:text-obsidian disabled:opacity-40 transition-colors"
          title={t(
            "將此鏡獨立拆出為新 Clip（便於改走 Seedance 2.5 微表情或 Wan 3.0 備案）",
            "Split this shot into a new Clip (e.g., to route to Seedance 2.5 or Wan 3.0)"
          )}
        >
          <Scissors className="h-3 w-3" />
          {t("拆出新 Clip", "Split to New Clip")}
        </button>
      </div>
    );
  };

  const renderShotCard = (shot: StoryboardShot) => {
    const isLocked = shot.approvalStatus === "approved_locked";
    const isExpanded = expandedShotId === shot.shotId || editingShotId === shot.shotId;
    const isCommentOpen = commentOpenShotId === shot.shotId;
    const isEditing = editingShotId === shot.shotId;
    const isBeingRevised = Boolean(activeRun && runningTargetSet.has(shot.shotId));
    const isHighlighted = highlightedShotId === shot.shotId;
    const curComment = shotComments[`${ideaId}:${shot.shotId}`] || "";
    const camInfo = resolveShotCameraCard(shot);
    const camDisplayMove =
      camInfo.preset && isEn && shot.cameraMoveSummary?.startsWith(`${camInfo.preset.name}：`)
        ? getCamMovePrompt(camInfo.preset)
        : shot.cameraMoveSummary || getCamMovePrompt(camInfo.preset);
    const camDisplayFeeling = getCamFeeling(camInfo.preset);

    return (
      <div
        key={shot.shotId}
        data-shot-id={shot.shotId}
        className={`relative chamfer-card border transition-colors p-3 space-y-2 text-xs ${
          isHighlighted
            ? "border-gold ring-2 ring-gold bg-gold/15 gold-border-glow"
            : isLocked
            ? "border-l-4 border-gold bg-gold/5"
            : curComment.trim()
            ? "border-gold-border bg-panel-high"
            : "border-stroke bg-panel"
        }`}
      >
        {isBeingRevised && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-obsidian/80 backdrop-blur-[1px] text-xs font-semibold text-gold">
            <span className="font-mono-tech mr-1">{activeRun?.engine.toUpperCase()}</span>
            {t("正在修訂此鏡...", "Revising this shot...")}
          </div>
        )}

        {/* 卡片標頭 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="chamfer-sm border border-gold-border bg-gold/15 px-2 py-0.5 font-mono-tech font-bold text-gold">
              {shot.shotNumber}
            </span>
            <span className="font-mono-tech text-[11px] text-zinc-400">
              {shot.startSec}s–{shot.endSec}s ({shot.durationSec}s)
            </span>
            <span className="border border-stroke bg-obsidian px-1.5 py-0.5 text-[11px] text-zinc-200">
              {shot.shotSize}
            </span>
            <span className="text-[11px] text-zinc-400 truncate max-w-[180px]">
              {camDisplayMove}
            </span>
            {shot.manualEdited && (
              <span className="border border-stroke bg-panel-high px-1.5 py-0.5 font-mono-tech text-[10px] text-zinc-200">
                {t(`手改 v${shot.shotVersion}`, `Edited v${shot.shotVersion}`)}
              </span>
            )}
            {isHighlighted && (
              <span className="bg-gold px-1.5 py-0.5 text-[10px] font-bold text-obsidian">
                {t("來自審片室定位", "From Screening Room")}
              </span>
            )}
          </div>

          {/* 友善操作鍵 */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void handleToggleLock(shot)}
              title={
                isLocked
                  ? t("解除鎖定", "Unlock shot")
                  : t("定稿鎖定（防 AI 誤改）", "Lock shot (protect from AI edits)")
              }
              className={`inline-flex items-center gap-1 chamfer-sm border px-2.5 py-1.5 text-[11px] font-semibold min-h-[36px] transition-colors ${
                isLocked
                  ? "border-gold bg-gold text-obsidian hover:bg-gold-light"
                  : "border-stroke bg-obsidian text-zinc-300 hover:border-gold-border hover:text-gold"
              }`}
            >
              {isLocked ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
              <span>{isLocked ? t("已鎖定", "Locked") : t("鎖定", "Lock")}</span>
            </button>

            <button
              type="button"
              disabled={isLocked}
              onClick={() =>
                setCommentOpenShotId(isCommentOpen ? null : shot.shotId)
              }
              className={`inline-flex items-center gap-1 chamfer-sm border px-2.5 py-1.5 text-[11px] min-h-[36px] disabled:opacity-35 transition-colors ${
                curComment.trim() || isCommentOpen
                  ? "border-gold bg-gold/20 text-gold font-semibold"
                  : "border-stroke bg-obsidian text-zinc-300 hover:border-gold-border hover:text-ink"
              }`}
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              <span>
                {t("點評", "Note")}
                {curComment.trim() ? " ●" : ""}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (isEditing) {
                  setEditingShotId(null);
                } else {
                  setShotDraft({ ...shot });
                  setEditingShotId(shot.shotId);
                  setExpandedShotId(shot.shotId);
                }
              }}
              className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-[11px] text-zinc-300 hover:border-gold-border hover:text-ink min-h-[36px] transition-colors"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("編輯", "Edit")}</span>
            </button>
          </div>
        </div>

        {/* 內嵌 60fps 運鏡基準卡視覺預覽（零實拍經驗也能一眼看懂本鏡怎麼動） */}
        {!isEditing && (
          <div className="grid grid-cols-1 sm:grid-cols-[164px_minmax(0,1fr)] gap-2 rounded-sm border border-gold-border/50 bg-obsidian/75 p-2 items-center">
            <CameraMotionPreview motionType={camInfo.motionType} active={isExpanded} compact />
            <div className="min-w-0 space-y-0.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono-tech rounded-sm border border-gold-border bg-gold/10 px-1 py-0.5 text-[9px] font-bold text-gold">
                  CAM
                </span>
                <span className="font-bold text-ink truncate">
                  {getCamName(camInfo.preset, camInfo.motionType)}
                </span>
                {camInfo.preset?.focalLengthHint && (
                  <span className="font-mono-tech text-[10px] text-gold-light">
                    {formatFocalLengthHint(camInfo.preset.focalLengthHint, isEn)}
                  </span>
                )}
                {camInfo.isAutoMatched && (
                  <span className="border border-stroke bg-panel px-1 py-0.5 font-mono-tech text-[9px] text-zinc-400">
                    {t("自動推斷", "Auto")}
                  </span>
                )}
              </div>
              {camDisplayFeeling && (
                <div className="text-[10px] font-semibold text-gold-light truncate">
                  {t("體感：", "Feel: ")}
                  {camDisplayFeeling}
                </div>
              )}
              <div className="text-[10px] text-zinc-400 line-clamp-1">
                {camDisplayMove}
              </div>
            </div>
          </div>
        )}

        {/* 收合 3 行精簡預覽（或原地編輯表單） */}
        {isEditing ? (
          <div className="space-y-2 rounded-sm border border-gold-border bg-obsidian p-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] text-zinc-400">{t("秒數", "Duration (s)")}</span>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={shotDraft.durationSec ?? shot.durationSec}
                  onChange={(e) =>
                    setShotDraft({ ...shotDraft, durationSec: Number(e.target.value) })
                  }
                  className="w-full rounded-sm border border-stroke bg-panel px-2 py-1.5 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-zinc-400">{t("景別", "Shot Size")}</span>
                <input
                  value={shotDraft.shotSize ?? ""}
                  onChange={(e) => setShotDraft({ ...shotDraft, shotSize: e.target.value })}
                  className="w-full rounded-sm border border-stroke bg-panel px-2 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-zinc-400">{t("運鏡", "Camera Move")}</span>
                <input
                  value={shotDraft.cameraMoveSummary ?? ""}
                  onChange={(e) =>
                    setShotDraft({ ...shotDraft, cameraMoveSummary: e.target.value })
                  }
                  className="w-full rounded-sm border border-stroke bg-panel px-2 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                />
              </label>
            </div>
            {!isLocked &&
              renderCameraQuickApplyBar(
                `edit:${shot.shotId}`,
                shotDraft.cameraMoveSummary ?? "",
                (cam) => {
                  const applied = buildCameraStyleAppliedFields(
                    cam,
                    shotDraft.controlTags ?? shot.controlTags ?? []
                  );
                  setShotDraft({
                    ...shotDraft,
                    cameraStyleId: applied.cameraStyleId,
                    cameraMoveSummary: applied.cameraMoveSummary,
                    controlTags: applied.controlTags,
                  });
                },
                saving
              )}
            <label className="block space-y-1">
              <span className="text-[10px] text-zinc-400">
                {t("首幀構圖", "Opening Frame")}
              </span>
              <textarea
                rows={2}
                value={shotDraft.openingFrame ?? ""}
                onChange={(e) =>
                  setShotDraft({ ...shotDraft, openingFrame: e.target.value })
                }
                className="w-full rounded-sm border border-stroke bg-panel p-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] text-zinc-400">
                {t("物理動作與微表情", "Action & Micro-Expressions")}
              </span>
              <textarea
                rows={2}
                value={shotDraft.mainAction ?? ""}
                onChange={(e) => setShotDraft({ ...shotDraft, mainAction: e.target.value })}
                className="w-full rounded-sm border border-stroke bg-panel p-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] text-zinc-400">
                {t("終態（接下鏡首幀）", "End State (links to next shot)")}
              </span>
              <input
                value={shotDraft.endState ?? ""}
                onChange={(e) => setShotDraft({ ...shotDraft, endState: e.target.value })}
                className="w-full rounded-sm border border-stroke bg-panel px-2 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
              />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] text-zinc-400">
                  {t("聲景提示", "Sound / Ambience")}
                </span>
                <input
                  value={shotDraft.soundHint ?? ""}
                  onChange={(e) => setShotDraft({ ...shotDraft, soundHint: e.target.value })}
                  className="w-full rounded-sm border border-stroke bg-panel px-2 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-zinc-400">
                  {t(
                    "資產代碼（逗號分隔，如 C01,S01,A01）",
                    "Asset Codes (comma-separated, e.g. C01,S01,A01)"
                  )}
                </span>
                <input
                  value={(shotDraft.assetCodes ?? []).join(",")}
                  onChange={(e) =>
                    setShotDraft({
                      ...shotDraft,
                      assetCodes: e.target.value
                        .split(/[,，\s]+/)
                        .map((x) => x.trim().toUpperCase())
                        .filter(Boolean),
                    })
                  }
                  className="w-full rounded-sm border border-stroke bg-panel px-2 py-1.5 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                />
              </label>
            </div>
            <div className="flex items-center justify-between pt-1">
              {!isLocked ? (
                <button
                  type="button"
                  onClick={() => void handleDeleteShot(shot)}
                  className="inline-flex items-center gap-1 chamfer-sm border border-signal bg-signal/10 px-2.5 py-1.5 text-[11px] text-signal-bright hover:bg-signal hover:text-white transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("刪除此鏡", "Delete Shot")}
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditingShotId(null)}
                  className="chamfer-sm border border-stroke bg-panel px-3 py-1.5 text-xs text-zinc-300 hover:text-ink"
                >
                  {t("取消", "Cancel")}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveShotEdit(shot, shotDraft, true)}
                  className="inline-flex items-center gap-1 chamfer-sm bg-gold px-3.5 py-1.5 text-xs font-bold text-obsidian hover:bg-gold-light transition-colors"
                >
                  <Save className="h-3.5 w-3.5" />
                  {t("儲存", "Save")}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div
            onClick={() => setExpandedShotId(isExpanded ? null : shot.shotId)}
            className="cursor-pointer space-y-1 text-zinc-200 leading-relaxed"
          >
            <div className={isExpanded ? "" : "line-clamp-1"}>
              <span className="text-zinc-500">{t("首幀：", "Open: ")}</span>
              {shot.openingFrame || "—"}
            </div>
            <div className={isExpanded ? "" : "line-clamp-2"}>
              <span className="text-zinc-500">{t("動作：", "Action: ")}</span>
              {shot.mainAction || "—"}
            </div>
            <div className={isExpanded ? "" : "line-clamp-1"}>
              <span className="text-zinc-500">{t("終態：", "End: ")}</span>
              {shot.endState || "—"}
            </div>

            {shot.dialogue.length > 0 && (
              <div className="border-l-2 border-gold-border bg-obsidian/90 px-2.5 py-1.5 text-[11px] text-ink space-y-0.5">
                {shot.dialogue.map((d, di) => (
                  <div key={di}>
                    <strong className="font-mono-tech text-gold">{d.speakerCode}</strong>
                    {d.voiceAssetCode ? (
                      <span className="font-mono-tech text-zinc-400"> ({d.voiceAssetCode})</span>
                    ) : null}
                    {t(`「${d.line}」`, ` "${d.line}"`)}
                    <span className="ml-1.5 font-mono-tech text-[10px] text-zinc-400">
                      {t(`${d.charCount}字`, `${d.charCount} chars`)} · ~{d.estimatedSec}s ·{" "}
                      {d.mouthSync}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {isExpanded && (
              <div className="pt-1 space-y-1.5 text-[11px] text-zinc-400">
                <div>
                  {t("聲景：", "Sound: ")}
                  {shot.soundHint || "—"}
                </div>
                <div>
                  {t("轉場：", "Transition: ")}
                  {shot.transitionNote || t("硬切", "Hard cut")}
                </div>
                {shot.lightingBurst && (
                  <div className="text-gold">
                    {t("本鏡爆發光色：", "Shot burst lighting: ")}
                    {shot.lightingBurst}
                  </div>
                )}
                {shot.controlTags.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {shot.controlTags.map((tag, ti) => (
                      <span
                        key={ti}
                        className="border border-gold-border/70 bg-obsidian px-1.5 py-0.5 font-mono-tech text-[10px] text-gold"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                {!isLocked && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="pt-1 border-t border-stroke/60"
                  >
                    {renderCameraQuickApplyBar(
                      `card:${shot.shotId}`,
                      shot.cameraMoveSummary,
                      (cam) => void handleQuickApplyCameraStyle(shot, cam),
                      saving
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 資產綁定晶片與風險徽章 */}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {shot.matchedAssets.map((a) => (
            <span
              key={a.assetCode}
              className={`px-1.5 py-0.5 font-mono-tech text-[10px] border ${
                a.bindStatus === "bound_material"
                  ? "border-gold-border bg-gold/10 text-gold"
                  : a.bindStatus === "bound_local_only"
                  ? "border-stroke bg-panel-high text-zinc-200"
                  : "border-signal/80 bg-signal/15 text-ink"
              }`}
              title={a.renoiseMaterialId ? `@${a.renoiseMaterialId}` : a.label}
            >
              {a.assetCode}
              {a.bindStatus === "bound_material"
                ? " ✓"
                : a.bindStatus === "missing_asset"
                ? t(" 缺料", " Missing")
                : ""}
            </span>
          ))}
          {shot.riskFlags.map((rf, ri) => (
            <span
              key={ri}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] border ${
                rf.severity === "error"
                  ? "bg-signal/15 text-ink border-signal/80"
                  : "bg-gold/10 text-gold-light border-gold-border"
              }`}
            >
              <AlertTriangle
                className={`h-3 w-3 shrink-0 ${
                  rf.severity === "error" ? "text-signal-bright" : "text-gold"
                }`}
              />
              {rf.message}
            </span>
          ))}
        </div>

        {/* Phase 4B：未鎖定鏡次跨 Clip 搬移與拆段控制 */}
        {renderCrossClipControls(shot)}

        {/* 單鏡點評槽（內建 12 顆戰術晶片 + 16px 系統語音友善輸入框） */}
        {isCommentOpen && !isLocked && (
          <div className="chamfer-sm border border-gold-border bg-obsidian p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-gold">
              <span>
                {t("對 ", "Revision note for ")}
                <span className="font-mono-tech">{shot.shotNumber}</span>
                {t(
                  " 給出修改點評（點晶片或用手機語音輸入）",
                  " (tap chips or type/dictate)"
                )}
              </span>
              <button
                type="button"
                onClick={() => setCommentOpenShotId(null)}
                className="text-zinc-400 hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1">
              {STORYBOARD_TACTICAL_CHIPS.map((chip) => {
                const chipLabel = isEn ? chip.labelEn : chip.label;
                const chipText = isEn ? chip.textEn : chip.text;
                const isApplied = curComment.includes(chipText) || curComment.includes(chip.text);
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => appendChipToShot(shot.shotId, chipText)}
                    className={`chamfer-sm border px-2 py-1 text-[10px] font-medium transition-colors ${
                      isApplied
                        ? "border-gold bg-gold text-obsidian font-semibold"
                        : "border-stroke bg-panel text-zinc-200 hover:border-gold hover:bg-gold hover:text-obsidian"
                    }`}
                  >
                    + {chipLabel}
                  </button>
                );
              })}
            </div>
            <textarea
              rows={2}
              value={curComment}
              onChange={(e) => setShotComment(ideaId, shot.shotId, e.target.value)}
              placeholder={t(
                "輸入修改意見（累積多鏡後於下方選 AI 編導引擎一次修訂）...",
                "Enter revision notes (batch across shots and dispatch below)..."
              )}
              className="w-full rounded-sm border border-stroke bg-panel p-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
            />
          </div>
        )}
      </div>
    );
  };

  // Phase 4B：桌機 36%/64% 分欄精修模式
  const renderSplitView = () => {
    if (!storyboard) return null;
    const allShots = storyboard.shots;
    const currentIdx = activeSplitShot
      ? allShots.findIndex((s) => s.shotId === activeSplitShot.shotId)
      : -1;
    const activeSplitClip = activeSplitShot
      ? storyboard.clips.find((c) => c.clipId === activeSplitShot.clipId) ?? null
      : null;
    const isSplitLocked = activeSplitShot?.approvalStatus === "approved_locked";
    const splitComment = activeSplitShot
      ? shotComments[`${ideaId}:${activeSplitShot.shotId}`] || ""
      : "";
    const isSplitHighlighted =
      Boolean(activeSplitShot) && highlightedShotId === activeSplitShot?.shotId;

    return (
      <div className="flex flex-col lg:flex-row gap-3 items-start">
        {/* 左側 36% 黏性欄：劇本對照 ＋ Clip/鏡次導覽 */}
        <div className="w-full lg:w-[36%] lg:sticky lg:top-0 lg:max-h-[calc(100vh-290px)] flex flex-col chamfer-card border border-stroke bg-panel overflow-hidden">
          <div className="grid grid-cols-2 border-b border-stroke bg-obsidian text-[11px] font-medium">
            <button
              type="button"
              onClick={() => setSplitLeftTab("nav")}
              className={`inline-flex items-center justify-center gap-1.5 py-2.5 transition-colors ${
                splitLeftTab === "nav"
                  ? "border-b-2 border-gold bg-gold/10 text-gold"
                  : "text-zinc-400 hover:text-ink"
              }`}
            >
              <Clapperboard className="h-3.5 w-3.5" />
              <span>{t("Clip/鏡次導覽", "Clip / Shot Nav")}</span>
            </button>
            <button
              type="button"
              onClick={() => setSplitLeftTab("script")}
              className={`inline-flex items-center justify-center gap-1.5 py-2.5 transition-colors ${
                splitLeftTab === "script"
                  ? "border-b-2 border-gold bg-gold/10 text-gold"
                  : "text-zinc-400 hover:text-ink"
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>{t("劇本對照", "Script Ref")}</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5 max-h-[520px] lg:max-h-none">
            {splitLeftTab === "script" ? (
              <div className="whitespace-pre-wrap text-xs leading-relaxed text-zinc-300">
                {scriptVer?.data.outputText ||
                  storyboard.inputScriptText ||
                  t(
                    "（尚無 Stage 2 劇本正文，請於「正文轉劇本」生成或貼上劇本。）",
                    '(No Stage 2 script yet. Generate in "Prose → Script" or paste one above.)'
                  )}
              </div>
            ) : (
              storyboard.clips
                .filter(
                  (c) => activeClipFilter === "ALL" || c.clipId === activeClipFilter
                )
                .map((clip) => {
                  const clipShotsAll = allShots.filter((s) => s.clipId === clip.clipId);
                  const clipShotsVisible = filteredShots.filter(
                    (s) => s.clipId === clip.clipId
                  );
                  const isEmptyClip = clipShotsAll.length === 0;

                  return (
                    <div
                      key={clip.clipId}
                      className="chamfer-sm border border-stroke bg-obsidian/80 p-2 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono-tech font-bold text-gold">
                            {clip.clipId}
                          </span>
                          <span className="truncate text-ink font-medium">
                            {clip.title || t("分段", "Clip")}
                          </span>
                          <span className="shrink-0 font-mono-tech text-[10px] text-zinc-400">
                            {clip.targetDurationSec}s
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {isEmptyClip && storyboard.clips.length > 1 && (
                            <button
                              type="button"
                              disabled={mutatingClip}
                              onClick={() => void handleDeleteEmptyClip(clip)}
                              className="inline-flex items-center gap-0.5 rounded-sm border border-signal/80 bg-signal/15 px-1.5 py-0.5 text-[10px] text-signal-bright hover:bg-signal hover:text-white disabled:opacity-40"
                              title={t("移除空段", "Remove empty clip")}
                            >
                              <Trash2 className="h-3 w-3" />
                              {t("刪空段", "Remove")}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleAddManualShot(clip.clipId)}
                            className="border border-stroke bg-panel p-1 text-zinc-400 hover:border-gold-border hover:text-gold"
                            title={t(`於 ${clip.clipId} 新增鏡次`, `Add shot to ${clip.clipId}`)}
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {clipShotsVisible.length === 0 ? (
                        <div className="py-2 text-center text-[10px] text-zinc-500">
                          {isEmptyClip
                            ? t("（空段落）", "(Empty clip)")
                            : t("（目前篩選無鏡次）", "(No shots in filter)")}
                        </div>
                      ) : (
                        <div className="space-y-1">
                          {clipShotsVisible.map((s) => {
                            const isSelected = activeSplitShot?.shotId === s.shotId;
                            const isLocked = s.approvalStatus === "approved_locked";
                            const hasComment = Boolean(activeShotComments[s.shotId]);
                            const hasRisk = s.riskFlags.length > 0;
                            return (
                              <button
                                key={s.shotId}
                                type="button"
                                onClick={() => setSelectedSplitShotId(s.shotId)}
                                className={`flex w-full items-center justify-between gap-1.5 chamfer-sm border px-2 py-1.5 text-left text-[11px] transition-colors ${
                                  isSelected
                                    ? "border-gold bg-gold/15 text-ink"
                                    : "border-transparent bg-panel/80 text-zinc-300 hover:border-stroke hover:bg-panel-high"
                                }`}
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-mono-tech font-bold text-gold shrink-0">
                                    {s.shotNumber}
                                  </span>
                                  <span className="font-mono-tech text-[10px] text-zinc-400 shrink-0">
                                    {s.durationSec}s
                                  </span>
                                  <span className="truncate text-[11px] text-zinc-300">
                                    {s.shotSize}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {isLocked && (
                                    <Lock className="h-3 w-3 text-gold" />
                                  )}
                                  {hasComment && (
                                    <span
                                      className="h-2 w-2 rounded-full bg-gold"
                                      title={t("有待送出點評", "Has pending revision note")}
                                    />
                                  )}
                                  {hasRisk && (
                                    <AlertTriangle className="h-3 w-3 text-signal-bright" />
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
            )}
          </div>
        </div>

        {/* 右側 64% 主編修區 */}
        <div className="flex-1 min-w-0 w-full space-y-3">
          {!activeSplitShot ? (
            <div className="chamfer-card border border-dashed border-stroke py-12 text-center text-xs text-zinc-500">
              {t(
                "尚未選擇鏡次，請從左側導覽點選任一分鏡。",
                "Select a shot from the navigation panel on the left."
              )}
            </div>
          ) : (
            <div
              data-shot-id={activeSplitShot.shotId}
              className={`relative chamfer-card border p-3.5 space-y-3 text-xs transition-all ${
                isSplitHighlighted
                  ? "border-gold ring-2 ring-gold bg-gold/10 gold-border-glow"
                  : isSplitLocked
                  ? "border-gold-border bg-panel"
                  : "border-stroke bg-panel"
              }`}
            >
              {activeRun && runningTargetSet.has(activeSplitShot.shotId) && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-obsidian/80 backdrop-blur-[1px] text-xs font-semibold text-gold">
                  <span className="font-mono-tech mr-1">{activeRun.engine.toUpperCase()}</span>
                  {t("正在修訂此鏡...", "Revising this shot...")}
                </div>
              )}

              {/* 頂部鏡次導覽與鎖定切換 */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stroke pb-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={currentIdx <= 0}
                    onClick={() =>
                      currentIdx > 0 &&
                      setSelectedSplitShotId(allShots[currentIdx - 1].shotId)
                    }
                    className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-[11px] text-zinc-200 hover:border-gold-border hover:text-gold disabled:opacity-30"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    {t("上一鏡", "Prev")}
                  </button>
                  <span className="chamfer-sm border border-gold-border bg-gold/15 px-2.5 py-1 font-mono-tech font-bold text-gold">
                    {activeSplitShot.shotNumber}
                  </span>
                  <span className="font-mono-tech text-[11px] text-zinc-400">
                    {currentIdx + 1} / {allShots.length} · {activeSplitShot.clipId} ·{" "}
                    {activeSplitShot.startSec}s–{activeSplitShot.endSec}s
                  </span>
                  <button
                    type="button"
                    disabled={currentIdx < 0 || currentIdx >= allShots.length - 1}
                    onClick={() =>
                      currentIdx >= 0 &&
                      currentIdx < allShots.length - 1 &&
                      setSelectedSplitShotId(allShots[currentIdx + 1].shotId)
                    }
                    className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-[11px] text-zinc-200 hover:border-gold-border hover:text-gold disabled:opacity-30"
                  >
                    {t("下一鏡", "Next")}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {activeSplitClip && (
                    <>
                      <select
                        value={activeSplitClip.recommendedPlatform}
                        onChange={(e) =>
                          void handleUpdateClipRoute(activeSplitClip, {
                            recommendedPlatform: e.target.value as IdeaPlatform,
                          })
                        }
                        className="rounded-sm border border-stroke bg-obsidian px-2 py-1 text-base sm:text-[11px] text-zinc-200 focus:border-gold focus:outline-none"
                      >
                        <option value="renoise">{t("Renoise 積分", "Renoise Credits")}</option>
                        <option value="venice">Venice USD</option>
                      </select>
                      <select
                        value={activeSplitClip.recommendedEngine}
                        onChange={(e) =>
                          void handleUpdateClipRoute(activeSplitClip, {
                            recommendedEngine: e.target.value as IdeaVideoEngine,
                          })
                        }
                        className="rounded-sm border border-stroke bg-obsidian px-2 py-1 text-base sm:text-[11px] text-zinc-200 focus:border-gold focus:outline-none"
                      >
                        {ENGINE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {isEn ? opt.labelEn : opt.label}
                          </option>
                        ))}
                      </select>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleToggleLock(activeSplitShot)}
                    className={`inline-flex items-center gap-1 chamfer-sm border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                      isSplitLocked
                        ? "border-gold bg-gold text-obsidian hover:bg-gold-light"
                        : "border-stroke bg-obsidian text-zinc-300 hover:border-gold-border hover:text-gold"
                    }`}
                  >
                    {isSplitLocked ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <LockOpen className="h-3.5 w-3.5" />
                    )}
                    <span>{isSplitLocked ? t("已定稿鎖定", "Locked") : t("定稿鎖定", "Lock Shot")}</span>
                  </button>
                </div>
              </div>

              {/* 跨 Clip 搬移與拆段控制 */}
              {renderCrossClipControls(activeSplitShot)}

              {/* 完整編輯欄位 */}
              <div className="space-y-2.5 rounded-sm border border-stroke bg-obsidian/80 p-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-zinc-400">{t("秒數", "Duration (s)")}</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      value={splitDraft.durationSec ?? activeSplitShot.durationSec}
                      onChange={(e) => {
                        setSplitDraft({
                          ...splitDraft,
                          durationSec: Number(e.target.value),
                        });
                        setSplitDirty(true);
                      }}
                      className="w-full rounded-sm border border-stroke bg-panel px-2.5 py-1.5 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-zinc-400">{t("景別", "Shot Size")}</span>
                    <input
                      value={splitDraft.shotSize ?? ""}
                      onChange={(e) => {
                        setSplitDraft({ ...splitDraft, shotSize: e.target.value });
                        setSplitDirty(true);
                      }}
                      className="w-full rounded-sm border border-stroke bg-panel px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-zinc-400">
                      {t("運鏡封口", "Camera Move & Settle")}
                    </span>
                    <input
                      value={splitDraft.cameraMoveSummary ?? ""}
                      onChange={(e) => {
                        setSplitDraft({
                          ...splitDraft,
                          cameraMoveSummary: e.target.value,
                        });
                        setSplitDirty(true);
                      }}
                      className="w-full rounded-sm border border-stroke bg-panel px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                </div>

                {(() => {
                  const camInfo = resolveShotCameraCard({
                    cameraStyleId: splitDraft.cameraStyleId ?? activeSplitShot.cameraStyleId,
                    cameraMoveSummary:
                      splitDraft.cameraMoveSummary ?? activeSplitShot.cameraMoveSummary,
                    shotSize: splitDraft.shotSize ?? activeSplitShot.shotSize,
                    controlTags: splitDraft.controlTags ?? activeSplitShot.controlTags,
                  });
                  const camFeeling = getCamFeeling(camInfo.preset);
                  const camMove = getCamMovePrompt(camInfo.preset);
                  return (
                    <div className="grid grid-cols-1 sm:grid-cols-[200px_minmax(0,1fr)] gap-2.5 rounded-sm border border-gold-border/60 bg-panel/70 p-2.5 items-center">
                      <CameraMotionPreview motionType={camInfo.motionType} active compact />
                      <div className="space-y-1 text-[11px] min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono-tech rounded-sm border border-gold-border bg-gold/15 px-1.5 py-0.5 text-[9px] font-bold text-gold">
                            06·CAM
                          </span>
                          <span className="font-bold text-ink">
                            {getCamName(camInfo.preset, camInfo.motionType)}
                          </span>
                          {camInfo.preset?.focalLengthHint && (
                            <span className="font-mono-tech text-[10px] text-gold-light">
                              {formatFocalLengthHint(camInfo.preset.focalLengthHint, isEn)}
                            </span>
                          )}
                        </div>
                        {camFeeling && (
                          <div className="text-[10px] font-semibold text-gold-light">
                            {t("體感：", "Feel: ")}
                            {camFeeling}
                          </div>
                        )}
                        {camMove && (
                          <div className="text-[10px] leading-relaxed text-zinc-300 line-clamp-2">
                            {camMove}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {!isSplitLocked &&
                  renderCameraQuickApplyBar(
                    `split:${activeSplitShot.shotId}`,
                    splitDraft.cameraMoveSummary ?? "",
                    (cam) => {
                      const applied = buildCameraStyleAppliedFields(
                        cam,
                        splitDraft.controlTags ?? activeSplitShot.controlTags ?? []
                      );
                      setSplitDraft({
                        ...splitDraft,
                        cameraStyleId: applied.cameraStyleId,
                        cameraMoveSummary: applied.cameraMoveSummary,
                        controlTags: applied.controlTags,
                      });
                      setSplitDirty(true);
                    },
                    saving
                  )}

                {(splitDraft.controlTags ?? activeSplitShot.controlTags ?? []).length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] text-zinc-500">
                      {t("控場標籤：", "Control tags: ")}
                    </span>
                    {(splitDraft.controlTags ?? activeSplitShot.controlTags ?? []).map(
                      (tag, ti) => (
                        <span
                          key={ti}
                          className="border border-gold-border/70 bg-panel px-1.5 py-0.5 font-mono-tech text-[10px] text-gold"
                        >
                          {tag}
                        </span>
                      )
                    )}
                  </div>
                )}

                <label className="block space-y-1">
                  <span className="text-[10px] text-zinc-400">
                    {t("首幀構圖與站位", "Opening Frame & Blocking")}
                  </span>
                  <textarea
                    rows={2}
                    value={splitDraft.openingFrame ?? ""}
                    onChange={(e) => {
                      setSplitDraft({ ...splitDraft, openingFrame: e.target.value });
                      setSplitDirty(true);
                    }}
                    className="w-full rounded-sm border border-stroke bg-panel p-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[10px] text-zinc-400">
                    {t(
                      "物理動作與肉眼可見微表情",
                      "Physical Action & Visible Micro-Expressions"
                    )}
                  </span>
                  <textarea
                    rows={3}
                    value={splitDraft.mainAction ?? ""}
                    onChange={(e) => {
                      setSplitDraft({ ...splitDraft, mainAction: e.target.value });
                      setSplitDirty(true);
                    }}
                    className="w-full rounded-sm border border-stroke bg-panel p-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[10px] text-zinc-400">
                    {t("終態（對齊下鏡首幀）", "End State (match next opening frame)")}
                  </span>
                  <input
                    value={splitDraft.endState ?? ""}
                    onChange={(e) => {
                      setSplitDraft({ ...splitDraft, endState: e.target.value });
                      setSplitDirty(true);
                    }}
                    className="w-full rounded-sm border border-stroke bg-panel px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-zinc-400">
                      {t("聲景與擬音提示", "Ambience & Foley Hint")}
                    </span>
                    <input
                      value={splitDraft.soundHint ?? ""}
                      onChange={(e) => {
                        setSplitDraft({ ...splitDraft, soundHint: e.target.value });
                        setSplitDirty(true);
                      }}
                      className="w-full rounded-sm border border-stroke bg-panel px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-zinc-400">
                      {t("轉場落點", "Transition Out")}
                    </span>
                    <input
                      value={splitDraft.transitionNote ?? ""}
                      onChange={(e) => {
                        setSplitDraft({ ...splitDraft, transitionNote: e.target.value });
                        setSplitDirty(true);
                      }}
                      className="w-full rounded-sm border border-stroke bg-panel px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-zinc-400">
                      {t(
                        "資產代碼（逗號分隔，如 C01,S01,A01）",
                        "Asset Codes (comma-separated, e.g. C01,S01,A01)"
                      )}
                    </span>
                    <input
                      value={(splitDraft.assetCodes ?? []).join(",")}
                      onChange={(e) => {
                        setSplitDraft({
                          ...splitDraft,
                          assetCodes: e.target.value
                            .split(/[,，\s]+/)
                            .map((x) => x.trim().toUpperCase())
                            .filter(Boolean),
                        });
                        setSplitDirty(true);
                      }}
                      className="w-full rounded-sm border border-stroke bg-panel px-2.5 py-1.5 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-zinc-400">
                      {t(
                        "本鏡專屬爆發光色（時態隔離，選填）",
                        "Shot Burst Lighting (temporal isolation, optional)"
                      )}
                    </span>
                    <input
                      value={splitDraft.lightingBurst ?? ""}
                      onChange={(e) => {
                        setSplitDraft({ ...splitDraft, lightingBurst: e.target.value });
                        setSplitDirty(true);
                      }}
                      placeholder={t(
                        "僅本鏡啟用，不污染第 0 秒母色卡",
                        "Applies only to this shot; keeps 0s base palette clean"
                      )}
                      className="w-full rounded-sm border border-stroke bg-panel px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </label>
                </div>

                <div className="flex items-center justify-between pt-1">
                  {!isSplitLocked ? (
                    <button
                      type="button"
                      onClick={() => void handleDeleteShot(activeSplitShot)}
                      className="inline-flex items-center gap-1 chamfer-sm border border-signal bg-signal/10 px-2.5 py-1.5 text-[11px] text-signal-bright hover:bg-signal hover:text-white transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t("刪除此鏡", "Delete Shot")}
                    </button>
                  ) : (
                    <span className="text-[11px] text-gold">
                      {t(
                        "🔒 此鏡已鎖定，解鎖後方可刪除或交由 AI 修訂",
                        "🔒 Locked — unlock before deleting or revising via AI"
                      )}
                    </span>
                  )}

                  <div className="flex items-center gap-2">
                    {splitDirty && (
                      <span className="text-[11px] text-gold">
                        {t("尚未儲存變更", "Unsaved changes")}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={saving || !splitDirty}
                      onClick={() =>
                        void handleSaveShotEdit(activeSplitShot, splitDraft, false)
                      }
                      className="inline-flex items-center gap-1 chamfer-sm bg-gold px-3.5 py-1.5 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {saving ? t("儲存中...", "Saving...") : t("儲存本鏡", "Save Shot")}
                    </button>
                  </div>
                </div>
              </div>

              {/* 對白與資產／風險晶片 */}
              {activeSplitShot.dialogue.length > 0 && (
                <div className="border-l-2 border-gold-border bg-obsidian/90 px-3 py-2 text-[11px] text-ink space-y-0.5">
                  {activeSplitShot.dialogue.map((d, di) => (
                    <div key={di}>
                      <strong className="font-mono-tech text-gold">{d.speakerCode}</strong>
                      {d.voiceAssetCode ? (
                        <span className="font-mono-tech text-zinc-400"> ({d.voiceAssetCode})</span>
                      ) : null}
                      {t(`「${d.line}」`, ` "${d.line}"`)}
                      <span className="ml-1.5 font-mono-tech text-[10px] text-zinc-400">
                        {t(`${d.charCount}字`, `${d.charCount} chars`)} · ~{d.estimatedSec}s ·{" "}
                        {d.mouthSync}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5">
                {activeSplitShot.matchedAssets.map((a) => (
                  <span
                    key={a.assetCode}
                    className={`px-2 py-0.5 font-mono-tech text-[10px] border ${
                      a.bindStatus === "bound_material"
                        ? "border-gold-border bg-gold/10 text-gold"
                        : a.bindStatus === "bound_local_only"
                        ? "border-stroke bg-panel-high text-zinc-200"
                        : "border-signal/80 bg-signal/15 text-ink"
                    }`}
                    title={a.renoiseMaterialId ? `@${a.renoiseMaterialId}` : a.label}
                  >
                    {a.assetCode}
                    {a.bindStatus === "bound_material"
                      ? ` ✓ (${a.renoiseMaterialId})`
                      : a.bindStatus === "missing_asset"
                      ? t(" 缺料", " Missing")
                      : ""}
                  </span>
                ))}
                {activeSplitShot.riskFlags.map((rf, ri) => (
                  <span
                    key={ri}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] border ${
                      rf.severity === "error"
                        ? "bg-signal/15 text-ink border-signal/80"
                        : "bg-gold/10 text-gold-light border-gold-border"
                    }`}
                  >
                    <AlertTriangle
                      className={`h-3 w-3 shrink-0 ${
                        rf.severity === "error" ? "text-signal-bright" : "text-gold"
                      }`}
                    />
                    {rf.message}
                  </span>
                ))}
              </div>

              {/* 12 顆戰術點評晶片與點評輸入 */}
              <div className="chamfer-sm border border-gold-border bg-obsidian p-3 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-semibold text-gold">
                  <span>
                    <span className="font-mono-tech">{activeSplitShot.shotNumber}</span>{" "}
                    {t(
                      "單鏡修訂點評（12 顆實戰戰術晶片）",
                      "Revision Notes (12 Tactical Chips)"
                    )}
                  </span>
                  {isSplitLocked && (
                    <span className="text-[10px] text-zinc-400">
                      {t("已鎖定（解鎖後方可點評派修）", "Locked (unlock to add notes)")}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1">
                  {STORYBOARD_TACTICAL_CHIPS.map((chip) => {
                    const chipLabel = isEn ? chip.labelEn : chip.label;
                    const chipText = isEn ? chip.textEn : chip.text;
                    const isApplied =
                      splitComment.includes(chipText) || splitComment.includes(chip.text);
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        disabled={isSplitLocked}
                        onClick={() => appendChipToShot(activeSplitShot.shotId, chipText)}
                        className={`chamfer-sm border px-2.5 py-1 text-[10px] font-medium disabled:opacity-35 transition-colors ${
                          isApplied
                            ? "border-gold bg-gold text-obsidian font-semibold"
                            : "border-stroke bg-panel text-zinc-200 hover:border-gold hover:bg-gold hover:text-obsidian"
                        }`}
                      >
                        + {chipLabel}
                      </button>
                    );
                  })}
                </div>
                <textarea
                  rows={2}
                  disabled={isSplitLocked}
                  value={splitComment}
                  onChange={(e) =>
                    setShotComment(ideaId, activeSplitShot.shotId, e.target.value)
                  }
                  placeholder={
                    isSplitLocked
                      ? t(
                          "此鏡已定稿鎖定，無法加入 AI 修訂點評",
                          "This shot is locked; unlock to add AI revision notes"
                        )
                      : t(
                          "輸入修改意見（累積多鏡後於下方選 AI 編導引擎一次修訂）...",
                          "Enter revision notes (batch across shots and dispatch below)..."
                        )
                  }
                  className="w-full rounded-sm border border-stroke bg-panel p-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none disabled:opacity-40"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-obsidian">
      <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
        {isStale && (
          <div className="flex flex-wrap items-center justify-between gap-2 chamfer-sm border border-gold-border bg-gold/10 px-3 py-2 text-xs text-gold-light">
            <span>
              {t("上游劇本已更新至 ", "Upstream script updated to ")}
              <strong className="font-mono-tech text-gold">v{meta.currentVersions.script}</strong>
              {t("（目前分鏡源自 ", " (current storyboard derived from ")}
              <span className="font-mono-tech">v{meta.derivedFromVersions.storyboard}</span>
              {t("）。", ").")}
            </span>
            <button
              onClick={() => {
                setInputSource("upstream");
                setGenPanelOpen(true);
              }}
              className="chamfer-sm bg-gold/20 border border-gold px-2.5 py-1 text-[11px] font-semibold text-gold hover:bg-gold hover:text-obsidian transition-colors"
            >
              {t("展開重建面板", "Open Rebuild Panel")}
            </button>
          </div>
        )}

        {/* 獨立跳關／從劇本生成分鏡的折疊輸入面板 */}
        <div className="chamfer-sm border border-stroke bg-panel px-3 py-2 text-xs">
          <button
            type="button"
            onClick={() => setGenPanelOpen((v) => !v)}
            className="flex w-full items-center justify-between text-left font-medium text-ink"
          >
            <span>
              {storyboard
                ? t(
                    `劇本來源與重新生成（目前分鏡 v${sbVer?.version} · ${storyboard.clips.length} 段 / ${storyboard.shots.length} 鏡 / ${totalSec}s）`,
                    `Script Source & Rebuild (v${sbVer?.version} · ${storyboard.clips.length} clips / ${storyboard.shots.length} shots / ${totalSec}s)`
                  )
                : t(
                    "輸入劇本以執行「劇本轉分鏡」（可沿用 Stage 2 或直接貼劇本跳關）",
                    'Enter script to run "Script → Board" (use Stage 2 or paste directly)'
                  )}
            </span>
            {genPanelOpen ? <ChevronUp className="h-4 w-4 text-zinc-400" /> : <ChevronDown className="h-4 w-4 text-zinc-400" />}
          </button>

          {genPanelOpen && (
            <div className="mt-2.5 space-y-2 border-t border-stroke pt-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex chamfer-sm border border-stroke bg-obsidian p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setInputSource("upstream")}
                    className={`px-2 py-1 transition-colors ${
                      inputSource === "upstream"
                        ? "bg-gold text-obsidian font-semibold"
                        : "text-zinc-400 hover:text-ink"
                    }`}
                  >
                    {t("沿用劇本 ", "Use Script ")}
                    {scriptVer ? `v${scriptVer.version}` : t("(空)", "(empty)")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setInputSource("paste")}
                    className={`px-2 py-1 transition-colors ${
                      inputSource === "paste"
                        ? "bg-gold text-obsidian font-semibold"
                        : "text-zinc-400 hover:text-ink"
                    }`}
                  >
                    {t("直接貼劇本", "Paste Script")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setInputSource("file")}
                    className={`px-2 py-1 transition-colors ${
                      inputSource === "file"
                        ? "bg-gold text-obsidian font-semibold"
                        : "text-zinc-400 hover:text-ink"
                    }`}
                  >
                    {t("專案檔案", "Project File")}
                  </button>
                </div>

                {inputSource === "file" && (
                  <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                    <FolderOpen className="h-3.5 w-3.5 text-gold" />
                    <select
                      value={selectedFile}
                      onChange={(e) => void handleLoadFile(e.target.value)}
                      className="flex-1 rounded-sm border border-stroke bg-obsidian px-2 py-1 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    >
                      <option value="">{t("選擇劇本檔...", "Select script file...")}</option>
                      {scriptsFiles.map((f) => (
                        <option key={f.path} value={f.path}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <textarea
                rows={5}
                readOnly={inputSource === "upstream"}
                value={scriptInputText}
                onChange={(e) => setInputDraft(ideaId, "storyboard", e.target.value)}
                placeholder={t(
                  "貼上影視劇本內容後，在下方選擇 AI 編導引擎生成全部分鏡...",
                  "Paste a shooting script, then pick an AI Director LLM below to generate the storyboard..."
                )}
                className="w-full rounded-sm border border-stroke bg-obsidian p-2.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
              />
              <div
                className={`text-right font-mono-tech text-[11px] ${
                  isOverHard ? "text-signal-bright font-semibold" : "text-zinc-400"
                }`}
              >
                {inputLen.toLocaleString()} / {IDEA_STAGE_CHAR_LIMITS.storyboard.hard.toLocaleString()}{" "}
                {t("字", "chars")}
              </div>
            </div>
          )}
        </div>

        {/* 待驗收 Diff 修訂提案置頂閘門 */}
        {pendingProposal && storyboard && (
          <RevisionDiffOverlay
            projectId={projectId}
            ideaId={ideaId}
            ideaRevision={meta.revision}
            storyboard={storyboard}
            proposal={pendingProposal}
            onUnlockShot={handleUnlockById}
          />
        )}

        {/* 同窗全分鏡檢閱與修改工作台 */}
        {storyboard && (
          <>
            {/* 折疊視覺聖經 StyleBible */}
            <div className="chamfer-sm border border-stroke bg-panel px-3 py-2 text-xs">
              <button
                type="button"
                onClick={() => setBibleOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="font-semibold text-gold">
                    {t("視覺聖經", "Style Bible")}
                  </span>
                  <span className="border border-stroke bg-obsidian px-1.5 py-0.5 font-mono-tech text-[11px] text-ink">
                    {storyboard.styleBible.aspectRatio}
                  </span>
                  <span className="border border-stroke bg-obsidian px-1.5 py-0.5 font-mono-tech text-[11px] text-zinc-300">
                    {storyboard.styleBible.filmStock}
                  </span>
                  <span className="text-[11px] text-zinc-400 truncate max-w-[260px]">
                    {storyboard.styleBible.lightingDirection || storyboard.styleBible.audioBaseline}
                  </span>
                </div>
                {bibleOpen ? <ChevronUp className="h-4 w-4 text-zinc-400" /> : <ChevronDown className="h-4 w-4 text-zinc-400" />}
              </button>
              {bibleOpen && (
                <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 border-t border-stroke pt-2.5 text-[11px] text-zinc-300">
                  <div>
                    <span className="text-zinc-500">
                      {t("第 0 秒母色卡 (65/25/10)：", "0s Base Palette (65/25/10): ")}
                    </span>
                    {storyboard.styleBible.colorPalette.primary65} /{" "}
                    {storyboard.styleBible.colorPalette.secondary25} /{" "}
                    {storyboard.styleBible.colorPalette.baseAccent10}
                  </div>
                  <div>
                    <span className="text-zinc-500">
                      {t("爆發色卡（僅限指定鏡）：", "Burst Accents (per-shot only): ")}
                    </span>
                    {storyboard.styleBible.colorPalette.burstAccents
                      .map((b) => `${b.shotId}:${b.colorDesc}`)
                      .join(t("；", "; ")) || t("無", "None")}
                  </div>
                  <div>
                    <span className="text-zinc-500">
                      {t("狀態單調軸：", "Monotonic State Axis: ")}
                    </span>
                    {storyboard.styleBible.stateMonotonicAxis || "—"}
                  </div>
                  <div>
                    <span className="text-zinc-500">
                      {t("聲景基線：", "Audio Baseline: ")}
                    </span>
                    {storyboard.styleBible.audioBaseline || "—"}
                  </div>
                </div>
              )}
            </div>

            {/* Phase 5：黑金雙視圖切換條（文字分鏡精修 ↔ 視覺首幀牆） */}
            <div className="flex flex-wrap items-center justify-between gap-2 chamfer-sm border border-gold-border/70 bg-panel px-2.5 py-2 text-xs">
              <div className="inline-flex items-center gap-1 border border-stroke bg-obsidian p-0.5">
                <button
                  type="button"
                  onClick={() => setWorkbenchMode("text")}
                  className={`inline-flex items-center gap-1.5 chamfer-sm px-3 py-1.5 font-semibold transition-colors ${
                    workbenchMode === "text"
                      ? "bg-gold text-obsidian"
                      : "text-zinc-300 hover:text-ink"
                  }`}
                >
                  <Clapperboard className="h-3.5 w-3.5" />
                  <span>{t("文字分鏡精修", "Text Storyboard")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setWorkbenchMode("keyframes")}
                  className={`inline-flex items-center gap-1.5 chamfer-sm px-3 py-1.5 font-semibold transition-colors ${
                    workbenchMode === "keyframes"
                      ? "bg-gold text-obsidian"
                      : "text-zinc-300 hover:text-gold"
                  }`}
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>{t("視覺首幀牆", "Keyframe Wall")}</span>
                  <span
                    className={`px-1.5 py-0.2 font-mono-tech text-[10px] ${
                      workbenchMode === "keyframes"
                        ? "bg-obsidian/20 text-obsidian"
                        : "border border-gold-border/60 bg-gold/10 text-gold"
                    }`}
                  >
                    {keyframeCount}/{storyboard.shots.length}
                  </span>
                </button>
              </div>
              <span className="text-[11px] text-zinc-400">
                {workbenchMode === "keyframes"
                  ? t(
                      "先看 8 種畫幅視覺首幀、確認構圖滿意再鋪上畫布生片（I2V）",
                      "Preview 8 aspect ratios and approve frames before placing on canvas (I2V)"
                    )
                  : t(
                      "逐鏡精修節奏與運鏡，或切換至「視覺首幀牆」批次生圖驗收",
                      'Refine pacing and camera per shot, or switch to "Keyframe Wall" to batch render'
                    )}
              </span>
            </div>

            {workbenchMode === "keyframes" ? (
              <div className="space-y-3">
                <StoryboardKeyframeWall
                  projectId={projectId}
                  ideaId={ideaId}
                  ideaRevision={meta.revision}
                  storyboard={storyboard}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 chamfer-card border border-stroke bg-panel px-3.5 py-2.5 text-xs">
                  <span className="text-[11px] text-zinc-400">
                    {t(
                      "首幀定稿後可直接鋪上畫布生片，或前往下一步生成正式提示詞。",
                      "Once keyframes are locked, place them on canvas or proceed to compile prompts."
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveStage("prompts")}
                    className="inline-flex items-center gap-1.5 chamfer-sm bg-gold px-3.5 py-2 text-xs font-bold text-obsidian hover:bg-gold-light gold-border-glow transition-colors"
                  >
                    <span>{t("前往「完整提示詞」", "Go to Final Prompts")}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <>
            {/* 工具列：Clip 橫向藥丸（手機免巢狀） + 篩選 + 3 種檢視模式 + 對照劇本 */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                <button
                  type="button"
                  onClick={() => setActiveClipFilter("ALL")}
                  className={`shrink-0 chamfer-sm px-2.5 py-1 font-mono-tech text-[11px] font-medium border transition-colors ${
                    activeClipFilter === "ALL"
                      ? "border-gold bg-gold/15 text-gold"
                      : "border-stroke bg-obsidian text-zinc-400 hover:border-gold-border hover:text-zinc-200"
                  }`}
                >
                  {t(
                    `全部 (${storyboard.shots.length}鏡 · ${totalSec}s)`,
                    `All (${storyboard.shots.length} shots · ${totalSec}s)`
                  )}
                </button>
                {storyboard.clips.map((c) => (
                  <button
                    key={c.clipId}
                    type="button"
                    onClick={() => setActiveClipFilter(c.clipId)}
                    className={`shrink-0 chamfer-sm px-2.5 py-1 font-mono-tech text-[11px] font-medium border transition-colors ${
                      activeClipFilter === c.clipId
                        ? "border-gold bg-gold/15 text-gold"
                        : "border-stroke bg-obsidian text-zinc-400 hover:border-gold-border hover:text-zinc-200"
                    }`}
                  >
                    {c.clipId} ({c.targetDurationSec}s)
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={filter}
                  onChange={(e) => setFilter(e.target.value as typeof filter)}
                  className="rounded-sm border border-stroke bg-obsidian px-2 py-1 text-base sm:text-[11px] text-zinc-200 focus:border-gold focus:outline-none"
                >
                  <option value="all">
                    {t(`全部鏡次 (${storyboard.shots.length})`, `All Shots (${storyboard.shots.length})`)}
                  </option>
                  <option value="commented">
                    {t(`待送點評 (${commentedCount})`, `With Notes (${commentedCount})`)}
                  </option>
                  <option value="unlocked">
                    {t(
                      `未鎖定 (${storyboard.shots.length - lockedCount})`,
                      `Unlocked (${storyboard.shots.length - lockedCount})`
                    )}
                  </option>
                  <option value="locked">
                    {t(`已鎖定 🔒 (${lockedCount})`, `Locked 🔒 (${lockedCount})`)}
                  </option>
                  <option value="risk">
                    {t(`有提醒／缺料 (${riskCount})`, `Alerts / Missing (${riskCount})`)}
                  </option>
                </select>

                {/* 三態檢視模式切換：總覽清單 / 單鏡切卡 / 桌機 36/64 分欄精修 */}
                <div className="inline-flex chamfer-sm border border-stroke bg-obsidian p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setStoryboardViewMode("list")}
                    className={`px-2 py-1 transition-colors ${
                      storyboardViewMode === "list"
                        ? "bg-gold text-obsidian font-semibold"
                        : "text-zinc-400 hover:text-ink"
                    }`}
                  >
                    {t("總覽清單", "List")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStoryboardViewMode("triage")}
                    className={`px-2 py-1 transition-colors ${
                      storyboardViewMode === "triage"
                        ? "bg-gold text-obsidian font-semibold"
                        : "text-zinc-400 hover:text-ink"
                    }`}
                  >
                    {t("單鏡切卡", "Triage")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStoryboardViewMode("split")}
                    className={`hidden lg:inline-flex items-center gap-1 px-2 py-1 transition-colors ${
                      storyboardViewMode === "split"
                        ? "bg-gold text-obsidian font-semibold"
                        : "text-zinc-400 hover:text-ink"
                    }`}
                  >
                    <PanelLeft className="h-3 w-3" />
                    {t("分欄精修 (36/64)", "Split View (36/64)")}
                  </button>
                </div>

                {storyboardViewMode !== "split" && (
                  <button
                    type="button"
                    onClick={() => setScriptDrawerOpen((v) => !v)}
                    className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-panel px-2.5 py-1 text-[11px] text-zinc-200 hover:border-gold-border hover:text-gold transition-colors"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    {t("對照劇本", "Script Ref")}
                  </button>
                )}
              </div>
            </div>

            {scriptDrawerOpen && storyboardViewMode !== "split" && (
              <div className="chamfer-sm border border-stroke bg-obsidian p-3 max-h-48 overflow-y-auto whitespace-pre-wrap text-xs text-zinc-300">
                {storyboard.inputScriptText ||
                  scriptVer?.data.outputText ||
                  t("（無劇本原文）", "(No source script)")}
              </div>
            )}

            {/* 主分鏡區域：分欄精修 / 單鏡切卡 / 總覽清單 */}
            {storyboardViewMode === "split" ? (
              renderSplitView()
            ) : storyboardViewMode === "triage" ? (
              filteredShots.length === 0 ? (
                <div className="chamfer-card border border-dashed border-stroke py-8 text-center text-xs text-zinc-500">
                  {t("此篩選條件下無鏡次。", "No shots match the current filter.")}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between chamfer-sm border border-stroke bg-panel px-3 py-2 text-xs">
                    <button
                      type="button"
                      disabled={triageIdx <= 0}
                      onClick={() => setTriageIdx((i) => Math.max(0, i - 1))}
                      className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-3 py-1.5 text-zinc-200 hover:border-gold-border hover:text-gold disabled:opacity-30"
                    >
                      <ChevronLeft className="h-4 w-4" />
                      {t("上一鏡", "Prev")}
                    </button>
                    <span className="font-mono-tech font-semibold text-gold">
                      {filteredShots[Math.min(triageIdx, filteredShots.length - 1)]?.shotNumber}
                      {t("（", " (")}
                      {Math.min(triageIdx, filteredShots.length - 1) + 1} / {filteredShots.length}
                      {t("）", ")")}
                    </span>
                    <button
                      type="button"
                      disabled={triageIdx >= filteredShots.length - 1}
                      onClick={() =>
                        setTriageIdx((i) => Math.min(filteredShots.length - 1, i + 1))
                      }
                      className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-3 py-1.5 text-zinc-200 hover:border-gold-border hover:text-gold disabled:opacity-30"
                    >
                      {t("下一鏡", "Next")}
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                  {renderShotCard(
                    filteredShots[Math.min(triageIdx, filteredShots.length - 1)]
                  )}
                </div>
              )
            ) : (
              /* 總覽清單：Clip 分組標題條（含引擎／平台覆寫與移除空段） + Shots 卡 */
              <div className="space-y-4">
                {storyboard.clips
                  .filter(
                    (c) => activeClipFilter === "ALL" || c.clipId === activeClipFilter
                  )
                  .map((clip) => {
                    const clipShotsAll = storyboard.shots.filter(
                      (s) => s.clipId === clip.clipId
                    );
                    const clipShots = filteredShots.filter((s) => s.clipId === clip.clipId);
                    const isEmptyClip = clipShotsAll.length === 0;

                    return (
                      <div key={clip.clipId} className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 chamfer-sm border border-gold-border/80 bg-panel-high px-3 py-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="font-mono-tech font-bold text-gold">
                              {clip.clipId}
                            </span>
                            <span className="font-semibold text-ink">{clip.title}</span>
                            <span className="font-mono-tech text-[11px] text-zinc-400">
                              {clip.targetDurationSec}s ·{" "}
                              {t(
                                `${clipShotsAll.length} 鏡`,
                                `${clipShotsAll.length} shot${clipShotsAll.length !== 1 ? "s" : ""}`
                              )}{" "}
                              · {clip.generationMode}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <select
                              value={clip.recommendedPlatform}
                              onChange={(e) =>
                                void handleUpdateClipRoute(clip, {
                                  recommendedPlatform: e.target.value as IdeaPlatform,
                                })
                              }
                              className="rounded-sm border border-stroke bg-obsidian px-2 py-1 text-base sm:text-[11px] text-zinc-200 focus:border-gold focus:outline-none"
                            >
                              <option value="renoise">{t("Renoise 積分", "Renoise Credits")}</option>
                              <option value="venice">Venice USD</option>
                            </select>

                            <select
                              value={clip.recommendedEngine}
                              onChange={(e) =>
                                void handleUpdateClipRoute(clip, {
                                  recommendedEngine: e.target.value as IdeaVideoEngine,
                                })
                              }
                              className="rounded-sm border border-stroke bg-obsidian px-2 py-1 text-base sm:text-[11px] text-zinc-200 focus:border-gold focus:outline-none"
                            >
                              {ENGINE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {isEn ? opt.labelEn : opt.label}
                                </option>
                              ))}
                            </select>

                            {isEmptyClip && storyboard.clips.length > 1 && (
                              <button
                                type="button"
                                disabled={mutatingClip}
                                onClick={() => void handleDeleteEmptyClip(clip)}
                                className="inline-flex items-center gap-1 chamfer-sm border border-signal/80 bg-signal/15 px-2 py-1 text-[11px] text-signal-bright hover:bg-signal hover:text-white disabled:opacity-40 transition-colors"
                              >
                                <Trash2 className="h-3 w-3" />
                                {t("移除空段", "Remove Empty")}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => void handleAddManualShot(clip.clipId)}
                              className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-2 py-1 text-[11px] text-zinc-300 hover:border-gold-border hover:text-gold transition-colors"
                            >
                              <Plus className="h-3 w-3" />
                              {t("加鏡", "Add Shot")}
                            </button>
                          </div>
                        </div>

                        {clipShots.length === 0 ? (
                          <div className="chamfer-sm border border-dashed border-stroke py-4 text-center text-[11px] text-zinc-500">
                            {isEmptyClip
                              ? t(
                                  "此分段目前沒有鏡次（可點上方「移除空段」清理或點「+ 加鏡」補入）。",
                                  'This clip is empty (click "Remove Empty" above or "+ Add Shot" to add one).'
                                )
                              : t(
                                  "此分段在目前篩選條件下無鏡次。",
                                  "No shots in this clip match the current filter."
                                )}
                          </div>
                        ) : (
                          <div className="space-y-2">{clipShots.map(renderShotCard)}</div>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}

            {/* 全域點評列 ＋ 前往「完整提示詞」確認按鈕 */}
            <div className="chamfer-card border border-stroke bg-panel p-3.5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-gold">
                  {isEn ? (
                    <>
                      Global Revision Notes (sent with{" "}
                      <span className="font-mono-tech">{commentedCount}</span> shot note
                      {commentedCount !== 1 ? "s" : ""} to AI Director;{" "}
                      <span className="font-mono-tech">{lockedCount}</span> locked shot
                      {lockedCount !== 1 ? "s" : ""} protected)
                    </>
                  ) : (
                    <>
                      全域修改意見（會與已填的{" "}
                      <span className="font-mono-tech">{commentedCount}</span> 則單鏡點評一併送給 AI
                      編導引擎；已鎖定 <span className="font-mono-tech">{lockedCount}</span> 鏡絕不誤改）
                    </>
                  )}
                </span>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300">
                  <input
                    type="checkbox"
                    checked={allowAdjacent}
                    onChange={(e) => setAllowAdjacent(e.target.checked)}
                    className="accent-gold"
                  />
                  {t(
                    "允許對未鎖定相鄰鏡提出連動建議",
                    "Allow continuity suggestions on adjacent unlocked shots"
                  )}
                </label>
              </div>

              <textarea
                rows={2}
                value={globalComment}
                onChange={(e) => setGlobalComment(ideaId, e.target.value)}
                placeholder={t(
                  "例如：整體節奏再壓緊 20%，暗場尾聲加強壓抑感（或僅留空，直接用上方單鏡點評）...",
                  "e.g., Tighten overall pacing by 20% and heighten tension in the finale (or leave blank to send shot notes only)..."
                )}
                className="w-full rounded-sm border border-stroke bg-obsidian p-2.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stroke pt-2.5">
                <span className="text-[11px] text-zinc-400">
                  {hasAnyCritique
                    ? t(
                        "下方派工鈕將依據點評請 AI 編導引擎擬定修訂提案。",
                        "Dispatch below to have the AI Director draft a revision proposal."
                      )
                    : t(
                        "確認全部分鏡無誤後，可直接進入下一步生成正式提示詞！",
                        "Once all shots look good, proceed to compile final prompts!"
                      )}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveStage("prompts")}
                  className="inline-flex items-center gap-1.5 chamfer-sm bg-gold px-3.5 py-2 text-xs font-bold text-obsidian hover:bg-gold-light gold-border-glow transition-colors"
                >
                  <span>
                    {t(
                      "確認全部分鏡無誤 → 前往「完整提示詞」",
                      "Approve Storyboard → Final Prompts"
                    )}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
              </>
            )}
          </>
        )}
      </div>

      <AgentDispatchDock
        projectId={projectId}
        ideaId={ideaId}
        stage="storyboard"
        primaryLabel={
          !storyboard || (genPanelOpen && !hasAnyCritique)
            ? t("劇本轉分鏡", "Script → Board")
            : t(
                `依點評修訂分鏡 (${commentedCount > 0 ? `${commentedCount}鏡` : "全域"})`,
                `Revise Board (${commentedCount > 0 ? `${commentedCount} shot${commentedCount > 1 ? "s" : ""}` : "Global"})`
              )
        }
        disabled={
          !storyboard || (genPanelOpen && !hasAnyCritique)
            ? inputLen === 0 || isOverHard
            : !hasAnyCritique
        }
        disabledHint={
          !storyboard
            ? isOverHard
              ? t("超過 15,000 字硬上限", "Over 15,000 char hard limit")
              : t("請先輸入劇本", "Enter script first")
            : !hasAnyCritique
            ? t(
                "請先對任一鏡或全域填寫修改意見",
                "Add a shot note or global revision note first"
              )
            : undefined
        }
        summaryText={
          storyboard
            ? t(
                `鎖定保護 ${lockedCount} 鏡 · 待送點評 ${commentedCount} 鏡`,
                `Locked: ${lockedCount} · Pending notes: ${commentedCount}`
              )
            : undefined
        }
        onDispatch={handleDispatch}
      />
    </div>
  );
}
