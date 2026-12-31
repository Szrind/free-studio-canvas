import React from "react";
import {
  ReactFlow,
  Controls,
  ControlButton,
  MiniMap,
  ReactFlowProvider,
  applyNodeChanges,
  useReactFlow,
  useStoreApi,
  type Connection,
  type Edge,
  type EdgeChange,
  type EdgeTypes,
  type Node,
  type NodeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { CanvasEdge, CanvasNode, EdgeTargetHandle } from "@studio/shared";
import {
  Clapperboard,
  Scissors,
  ShieldCheck,
  ShieldAlert,
  Radio,
  Image as ImageIcon,
  FileText,
  Sparkles,
  Film,
  Layers,
  RefreshCw,
  LayoutTemplate,
  Lightbulb,
  Loader2,
  Smartphone,
  PanelLeft,
  ChevronDown,
  Palette,
  Wand2,
  Sun,
  Moon,
  Hand,
  Video,
  Trash2,
} from "lucide-react";
import { api } from "../api";
import { formatDefaultEpisodeName, useI18n } from "../i18n";
import { useStudioStore } from "../store";
import { useIdeaStore } from "../ideaStore";
import { studioNodeTypes } from "./nodes/StudioNodes";
import { DeletableStepEdge } from "./edges/DeletableStepEdge";
import { CameraCardsDeckPanel } from "./CameraCardsDeckPanel";
import { CircularBalanceIcon } from "./CircularBalanceGauge";
import { ParallaxBackdrop } from "./ParallaxBackdrop";
import { ParallaxTiltCard } from "./ParallaxTiltCard";
import { ReplicationDrawer } from "./ReplicationDrawer";
import { ApprovalModal } from "./ApprovalModal";
import { ActiveJobsStatusBar } from "./ActiveJobsPanel";
import { TemplateLibraryModal } from "./TemplateLibraryModal";
import { InspectorPanel } from "./InspectorPanel";
import { IdeaEvolutionModal } from "./idea/IdeaEvolutionModal";

const studioEdgeTypes: EdgeTypes = {
  deletableStep: DeletableStepEdge,
};

interface DesktopCanvasViewProps {
  /** 當嵌入於 MobileShell 第 4 格「畫布」時，隱藏外層頂部導覽列避免雙重 Header */
  embeddedInMobile?: boolean;
}

function DesktopCanvasInner({ embeddedInMobile }: DesktopCanvasViewProps) {
  const {
    health,
    veniceStatus,
    renoiseStatus,
    projects,
    currentProjectId,
    projectMeta,
    episodes,
    currentEpisodeId,
    revision,
    nodes,
    edges,
    pendingApprovals,
    activeJobs,
    analyses,
    templates,
    activeStyle,
    sseConnected,
    lastSyncNotice,
    sidebarOpen,
    drawerOpen,
    showCameraCardsOnCanvas,
    openCameraDeck,
    bootstrap,
    refreshProject,
    patchCanvasSafe,
    setSelectedNodeId,
    setSidebarOpen,
    setDrawerOpen,
    setApprovalModalOpen,
    setTemplateModalOpen,
    setStyleModalOpen,
    setProductionModalOpen,
    setPlatformsModalOpen,
    pushToast,
    uiTheme,
    toggleUiTheme,
  } = useStudioStore();
  const { t, isEn, lang, toggleUiLang } = useI18n();

  const {
    modalOpen: ideaModalOpen,
    activeRunsByStage,
    bundle: ideaBundle,
    setModalOpen: setIdeaModalOpen,
    setDisplayMode,
  } = useIdeaStore();

  const { fitView } = useReactFlow();
  const rfStore = useStoreApi();
  const [rfNodes, setRfNodes] = React.useState<Node[]>([]);
  const [selectedEdgeIds, setSelectedEdgeIds] = React.useState<string[]>([]);
  const [handZoomMode, setHandZoomMode] = React.useState(false);
  const canvasWrapRef = React.useRef<HTMLDivElement | null>(null);
  const deletingEdgeIdsRef = React.useRef<Set<string>>(new Set());
  const prevInteractiveRef = React.useRef<{
    nodesDraggable: boolean;
    nodesConnectable: boolean;
    elementsSelectable: boolean;
  } | null>(null);
  const prevNodeCountRef = React.useRef<number>(0);
  const viewportRef = React.useRef<{ x: number; y: number; zoom: number }>({
    x: 0,
    y: 0,
    zoom: 1,
  });

  const toggleHandZoomMode = React.useCallback(() => {
    setHandZoomMode((prev) => !prev);
  }, []);

  // 進入抓手縮放模式時快照並暫鎖互動旗標、收起右側檢視器；退出時原樣還原（避免 React Flow v12 略過 undefined 導致畫布永久鎖死）
  React.useEffect(() => {
    if (handZoomMode) {
      setSelectedNodeId(null);
      setSelectedEdgeIds((prev) => (prev.length === 0 ? prev : []));
      const st = rfStore.getState();
      if (!prevInteractiveRef.current) {
        prevInteractiveRef.current = {
          nodesDraggable: st.nodesDraggable,
          nodesConnectable: st.nodesConnectable,
          elementsSelectable: st.elementsSelectable,
        };
      }
      rfStore.setState({
        nodesDraggable: false,
        nodesConnectable: false,
        elementsSelectable: false,
      });
    } else if (prevInteractiveRef.current) {
      rfStore.setState(prevInteractiveRef.current);
      prevInteractiveRef.current = null;
    }
  }, [handZoomMode, rfStore, setSelectedNodeId]);

  React.useEffect(() => {
    return () => {
      if (prevInteractiveRef.current) {
        rfStore.setState(prevInteractiveRef.current);
        prevInteractiveRef.current = null;
      }
    };
  }, [rfStore]);

  // 抓手縮放模式啟用時，阻擋 iOS Safari 原生整頁手勢縮放，讓雙指捏合 100% 交給畫布 d3-zoom 處理
  React.useEffect(() => {
    if (!handZoomMode) return;
    const el = canvasWrapRef.current;
    if (!el) return;
    const stopSafariGesture = (e: Event) => {
      e.preventDefault();
    };
    el.addEventListener("gesturestart", stopSafariGesture, { passive: false });
    el.addEventListener("gesturechange", stopSafariGesture, { passive: false });
    el.addEventListener("gestureend", stopSafariGesture, { passive: false });
    return () => {
      el.removeEventListener("gesturestart", stopSafariGesture);
      el.removeEventListener("gesturechange", stopSafariGesture);
      el.removeEventListener("gestureend", stopSafariGesture);
    };
  }, [handZoomMode]);

  const hasActiveIdeaRun = Object.keys(activeRunsByStage).length > 0;
  const hasPendingIdeaDiff = Boolean(ideaBundle?.pendingProposal);

  // 將後端 nodes 同步進 React Flow 狀態，並嚴格保留 React Flow v12 的 measured / selected / dragging 屬性
  React.useEffect(() => {
    setRfNodes((prev) => {
      const prevMap = new Map(prev.map((n) => [n.id, n]));
      return nodes.map((n) => {
        const existing = prevMap.get(n.id);
        return {
          ...(existing ?? {}),
          id: n.id,
          type: n.type,
          position: existing?.dragging ? existing.position : n.position,
          data: n.data as unknown as Record<string, unknown>,
        };
      });
    });

    const visibleCount = showCameraCardsOnCanvas
      ? nodes.length
      : nodes.filter((n) => n.type !== "camera_motion").length;
    if (visibleCount > 0 && visibleCount !== prevNodeCountRef.current) {
      prevNodeCountRef.current = visibleCount;
      setTimeout(() => {
        void fitView({ padding: 0.2, duration: 350 });
      }, 120);
    } else {
      prevNodeCountRef.current = visibleCount;
    }
  }, [nodes, showCameraCardsOnCanvas, fitView]);

  const visibleRfNodes = React.useMemo(
    () =>
      showCameraCardsOnCanvas
        ? rfNodes
        : rfNodes.filter((n) => n.type !== "camera_motion"),
    [rfNodes, showCameraCardsOnCanvas]
  );

  const visibleEdges = React.useMemo(() => {
    if (showCameraCardsOnCanvas) return edges;
    const nodeTypeMap = new Map(nodes.map((n) => [n.id, n.type]));
    return edges.filter((e) => {
      const srcType = nodeTypeMap.get(e.source);
      const dstType = nodeTypeMap.get(e.target);
      const isCameraMotionEdge =
        srcType === "camera_motion" ||
        dstType === "camera_motion" ||
        (e.targetHandle === "camera_ref" && !srcType);
      return !isCameraMotionEdge;
    });
  }, [edges, nodes, showCameraCardsOnCanvas]);

  // 當連線因刪線／刪節點／切換運鏡卡可見性而移除時，自動清除已不存在的幽靈選中 ID
  React.useEffect(() => {
    setSelectedEdgeIds((prev) => {
      if (prev.length === 0) return prev;
      const visibleIds = new Set(visibleEdges.map((e) => e.id));
      const filtered = prev.filter((id) => visibleIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [visibleEdges]);

  const deleteEdgeIdsSafe = React.useCallback(
    async (ids: string[]) => {
      const uniqueIds = Array.from(new Set(ids.filter(Boolean))).filter(
        (id) => !deletingEdgeIdsRef.current.has(id)
      );
      if (uniqueIds.length === 0) return;

      const idSet = new Set(uniqueIds);
      uniqueIds.forEach((id) => deletingEdgeIdsRef.current.add(id));
      setSelectedEdgeIds((prev) => {
        const next = prev.filter((id) => !idSet.has(id));
        return next.length === prev.length ? prev : next;
      });

      try {
        const ok = await patchCanvasSafe({ deleteEdgeIds: uniqueIds });
        if (ok) {
          pushToast(
            "info",
            t(
              `已刪除 ${uniqueIds.length} 條連線`,
              `Deleted ${uniqueIds.length} connection${uniqueIds.length > 1 ? "s" : ""}`
            )
          );
        }
      } finally {
        uniqueIds.forEach((id) => deletingEdgeIdsRef.current.delete(id));
      }
    },
    [patchCanvasSafe, pushToast, t]
  );

  const handleDeleteEdgeById = React.useCallback(
    (edgeId: string) => {
      if (handZoomMode) return;
      void deleteEdgeIdsSafe([edgeId]);
    },
    [handZoomMode, deleteEdgeIdsSafe]
  );

  const handleSelectEdgeById = React.useCallback(
    (edgeId: string, multi: boolean) => {
      if (handZoomMode) return;
      setSelectedNodeId(null);
      setRfNodes((nds) =>
        nds.some((n) => n.selected)
          ? nds.map((n) => (n.selected ? { ...n, selected: false } : n))
          : nds
      );
      if (multi) {
        setSelectedEdgeIds((prev) =>
          prev.includes(edgeId)
            ? prev.filter((id) => id !== edgeId)
            : [...prev, edgeId]
        );
      } else {
        setSelectedEdgeIds((prev) =>
          prev.length === 1 && prev[0] === edgeId ? prev : [edgeId]
        );
      }
    },
    [handZoomMode, setSelectedNodeId]
  );

  const deleteEdgeLabel = t("刪除連線", "Delete connection");

  const rfEdges: Edge[] = React.useMemo(() => {
    const isLight = uiTheme === "light";
    const goldPrimary = isLight ? "#8A6B2D" : "#B3924D";
    const goldMuted = isLight ? "#8A6B2D" : "#7E693F";
    const selectedSet = new Set(selectedEdgeIds);

    return visibleEdges.map((e) => {
      const isOutput = e.targetHandle === "takes_in";
      const isCamRef = e.targetHandle === "camera_ref";
      const edgeLabel =
        e.data?.label || (e.data?.order ? `#${e.data.order}` : undefined);

      return {
        id: e.id,
        type: "deletableStep",
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        animated: isOutput,
        selected: selectedSet.has(e.id),
        interactionWidth: 24,
        data: {
          label: edgeLabel,
          isOutput,
          isCamRef,
          readOnly: handZoomMode,
          isLight,
          deleteLabel: deleteEdgeLabel,
          onDelete: handleDeleteEdgeById,
          onSelect: handleSelectEdgeById,
        },
        style: {
          stroke: isOutput ? goldPrimary : goldMuted,
          strokeWidth: isOutput ? 2.2 : isCamRef ? 1.5 : 1.75,
          strokeDasharray: isCamRef ? "4 3" : undefined,
        },
      };
    });
  }, [
    visibleEdges,
    selectedEdgeIds,
    uiTheme,
    handZoomMode,
    deleteEdgeLabel,
    handleDeleteEdgeById,
    handleSelectEdgeById,
  ]);

  const handleEdgesChange = React.useCallback((changes: EdgeChange[]) => {
    const selectChanges = changes.filter(
      (c): c is Extract<EdgeChange, { type: "select" }> => c.type === "select"
    );
    const removeIds = changes
      .filter(
        (c): c is Extract<EdgeChange, { type: "remove" }> => c.type === "remove"
      )
      .map((c) => c.id);

    if (selectChanges.length === 0 && removeIds.length === 0) return;

    setSelectedEdgeIds((prev) => {
      const next = new Set(prev);
      for (const c of selectChanges) {
        if (c.selected) next.add(c.id);
        else next.delete(c.id);
      }
      // remove 只在本地同步清掉選中 ID，實際刪線交由 onEdgesDelete 統一送單，避免重複打兩次 patchCanvasSafe
      for (const id of removeIds) {
        next.delete(id);
      }
      if (next.size === prev.length && prev.every((id) => next.has(id))) {
        return prev;
      }
      return Array.from(next);
    });
  }, []);

  const handleEdgeClick = React.useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      if (handZoomMode) return;
      const isMulti = event.shiftKey || event.metaKey || event.ctrlKey;
      setSelectedNodeId(null);
      setRfNodes((nds) =>
        nds.some((n) => n.selected)
          ? nds.map((n) => (n.selected ? { ...n, selected: false } : n))
          : nds
      );
      if (!isMulti) {
        setSelectedEdgeIds((prev) =>
          prev.length === 1 && prev[0] === edge.id ? prev : [edge.id]
        );
      }
      // Shift/Meta/Ctrl 多選交由 React Flow 的 onEdgesChange (select) 統一處理，避免重複反轉
    },
    [handZoomMode, setSelectedNodeId]
  );

  const handleNodesChange = React.useCallback((changes: NodeChange[]) => {
    setRfNodes((nds) => applyNodeChanges(changes, nds));
  }, []);

  const handleNodeDragStop = React.useCallback(
    (_evt: unknown, dragged: Node) => {
      const target = nodes.find((n) => n.id === dragged.id);
      if (!target) return;
      void patchCanvasSafe({
        upsertNodes: [{ ...target, position: dragged.position } as CanvasNode],
      });
    },
    [nodes, patchCanvasSafe]
  );

  const handleConnect = React.useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target) return;
      if (conn.source === conn.target) {
        pushToast(
          "warn",
          t("節點無法連接到自己", "A node cannot connect to itself")
        );
        return;
      }

      const src = nodes.find((n) => n.id === conn.source);
      const dst = nodes.find((n) => n.id === conn.target);
      if (!src || !dst) return;

      let targetHandle = (conn.targetHandle || undefined) as
        | EdgeTargetHandle
        | undefined;

      // 1) 02·PRM 左側「鏡」插槽（camera_ref）僅允許 06·CAM 運鏡卡連入
      if (targetHandle === "camera_ref" || dst.type === "prompt") {
        if (src.type !== "camera_motion") {
          pushToast(
            "warn",
            t(
              "02·PRM 左側「鏡」插槽僅供 06·CAM 運鏡卡連入；要接提示詞請先新增 03·IMG 或 04·VID 節點並連入「詞」插槽",
              "02·PRM left 'C' slot only accepts 06·CAM camera cards; to use a prompt, add a 03·IMG or 04·VID node and connect to its 'P' slot"
            )
          );
          return;
        }
        targetHandle = "camera_ref";
      }

      // 2) 06·CAM 運鏡卡僅允許連入 02·PRM 提示詞卡的「鏡」插槽
      if (src.type === "camera_motion") {
        if (dst.type !== "prompt") {
          pushToast(
            "warn",
            t(
              "06·CAM 運鏡卡僅供連入 02·PRM 提示詞卡的「鏡」插槽",
              "06·CAM camera cards can only connect to a 02·PRM prompt node's 'C' slot"
            )
          );
          return;
        }
        targetHandle = "camera_ref";
      }

      // 3) 來源型節點（01·AST / 06·CAM）沒有輸入插槽
      if (dst.type === "asset" || dst.type === "camera_motion") {
        pushToast(
          "warn",
          t(
            "此節點沒有輸入插槽，無法接收連線",
            "This node has no input sockets and cannot accept incoming connections"
          )
        );
        return;
      }

      // 4) 05·RES 成品櫃僅允許從 03·IMG / 04·VID（或素材卡）連入
      if (dst.type === "result" || targetHandle === "takes_in") {
        if (
          dst.type !== "result" ||
          (src.type !== "image_gen" &&
            src.type !== "video_gen" &&
            src.type !== "asset")
        ) {
          pushToast(
            "warn",
            t(
              "05·RES 成品櫃請從 03·IMG／04·VID（或素材卡）連入",
              "05·RES Result node only accepts connections from 03·IMG, 04·VID, or 01·AST asset nodes"
            )
          );
          return;
        }
        targetHandle = "takes_in";
      }

      // 5) 02·PRM 或「詞」(prompt) 插槽僅允許 02·PRM → 03·IMG / 04·VID (prompt)
      if (src.type === "prompt" || targetHandle === "prompt") {
        if (dst.type !== "image_gen" && dst.type !== "video_gen") {
          pushToast(
            "warn",
            t(
              "02·PRM 提示詞卡僅能連入 03·IMG 或 04·VID 節點的「詞」插槽",
              "02·PRM prompt nodes can only connect to the 'P' slot of 03·IMG or 04·VID nodes"
            )
          );
          return;
        }
        if (src.type !== "prompt") {
          pushToast(
            "warn",
            t(
              "「詞」插槽僅供 02·PRM 提示詞卡連入；參考圖／影／音請連入「圖／首／尾／影／音」插槽",
              "The 'P' (Prompt) slot only accepts 02·PRM prompt nodes; connect media to Img / 1st / End / Vid / Aud slots"
            )
          );
          return;
        }
        if (targetHandle && targetHandle !== "prompt") {
          pushToast(
            "warn",
            t(
              "02·PRM 提示詞卡請連入 03·IMG／04·VID 的「詞」插槽",
              "Connect 02·PRM prompt nodes to the 'P' (Prompt) slot on 03·IMG / 04·VID"
            )
          );
          return;
        }
        targetHandle = "prompt";
      }

      // 6) 其餘媒體參考連線（目標為 image_gen / video_gen）：缺省推斷為 ref_images
      if (!targetHandle) {
        targetHandle = "ref_images";
      }

      // 7) 防止相同 (source, target, targetHandle) 重複堆疊
      const isDuplicate = edges.some(
        (e) =>
          e.source === conn.source &&
          e.target === conn.target &&
          (e.targetHandle || undefined) === targetHandle
      );
      if (isDuplicate) {
        pushToast("warn", t("此連線已存在", "This connection already exists"));
        return;
      }

      const existingSameHandle = edges.filter(
        (e) => e.target === conn.target && e.targetHandle === targetHandle
      ).length;
      const newEdge: CanvasEdge = {
        id: `edge_${conn.source}_${conn.target}_${Date.now().toString(36)}`,
        source: conn.source,
        target: conn.target,
        sourceHandle: conn.sourceHandle || undefined,
        targetHandle,
        data:
          targetHandle === "ref_images" || targetHandle === "camera_ref"
            ? { order: existingSameHandle + 1 }
            : undefined,
      };
      void patchCanvasSafe({ upsertEdges: [newEdge] });
    },
    [nodes, edges, patchCanvasSafe, pushToast, t]
  );

  const handleNodesDelete = React.useCallback(
    (deleted: Node[]) => {
      if (deleted.length === 0) return;
      void patchCanvasSafe({ deleteNodeIds: deleted.map((n) => n.id) });
    },
    [patchCanvasSafe]
  );

  const handleEdgesDelete = React.useCallback(
    (deleted: Edge[]) => {
      if (deleted.length === 0) return;
      void deleteEdgeIdsSafe(deleted.map((e) => e.id));
    },
    [deleteEdgeIdsSafe]
  );

  const addQuickNode = async (type: CanvasNode["type"]) => {
    const id = `node_${type}_${Date.now().toString(36).slice(-5)}`;
    const offset = (nodes.length % 6) * 45;
    const position = { x: 140 + offset, y: 120 + offset };

    let newNode: CanvasNode;
    if (type === "asset") {
      newNode = {
        id,
        type: "asset",
        position,
        data: {
          label: t("參考素材", "Reference Asset"),
          assetRole: "character",
          mediaType: "image",
          filePath: "",
        },
      };
    } else if (type === "prompt") {
      newNode = {
        id,
        type: "prompt",
        position,
        data: {
          label: t("分鏡提示詞", "Shot Prompt"),
          content: "",
          sourceTag: "手動微調",
          history: [],
        },
      };
    } else if (type === "camera_motion") {
      newNode = {
        id,
        type: "camera_motion",
        position,
        data: {
          label: t("SH01 · 緩推逼近", "SH01 · Slow Dolly In"),
          cameraStyleId: "slow_dolly_in",
          appliedCameraStyleId: "slow_dolly_in",
          shotNumber: "SH01",
          timeRangeLabel: "0-4s",
          durationSec: 4,
          cameraMoveSummary: t(
            "攝影機沿中軸線勻速極緩慢平穩前推逼近主體",
            "Camera pushes slowly and steadily forward along the center axis toward the subject."
          ),
          autoMatched: false,
          usedByShots: ["SH01 (0-4s)"],
          pendingPromptSync: false,
        },
      };
    } else if (type === "image_gen") {
      newNode = {
        id,
        type: "image_gen",
        position,
        data: {
          label: t("生圖節點", "Image Gen"),
          provider: "venice",
          presetId: "venice.seedream_v5_5",
          mode: "text_to_image",
          params: { aspect_ratio: "21:9", output_format: "png" },
        },
      };
    } else if (type === "video_gen") {
      newNode = {
        id,
        type: "video_gen",
        position,
        data: {
          label: t("HappyWan 生片", "HappyWan Video"),
          provider: "venice",
          presetId: "venice.happywan_r2v",
          params: { duration: "10s", resolution: "480p", aspect_ratio: "21:9", audio: true },
        },
      };
    } else {
      newNode = {
        id,
        type: "result",
        position,
        data: {
          label: t("結果與版本櫃", "Results & Takes"),
          selectedTakeId: null,
          takes: [],
        },
      };
    }

    const ok = await patchCanvasSafe({ upsertNodes: [newNode] });
    if (ok) {
      setSelectedNodeId(id);
      if (type === "camera_motion") {
        openCameraDeck({ promptId: null, pendingOnly: false });
      }
    }
  };

  const toggleApprovalGuard = async () => {
    if (!currentProjectId || !projectMeta) return;
    const next = !projectMeta.settings.requireApprovalForPaidRuns;
    await api.updateSettings(currentProjectId, { requireApprovalForPaidRuns: next });
    await refreshProject(currentProjectId, true);
    pushToast(
      "info",
      next
        ? t(
            "已開啟扣費人工核准閘門（Agent 呼叫 run_node 須您確認）",
            "Enabled cost approval guard (agent run_node calls require your confirmation)"
          )
        : t(
            "已關閉人工核准閘門（Agent 呼叫將直接進入佇列）",
            "Disabled cost approval guard (agent calls will queue directly)"
          )
    );
  };

  const toggleProviderMode = async () => {
    const current = health?.providerMode || "mock";
    const next: "mock" | "live" = current === "live" ? "mock" : "live";
    if (next === "live") {
      const ok = window.confirm(
        t(
          "確定切換至【LIVE 正式扣費模式】嗎？\n\n切換後將真正呼叫 Venice AI API 生圖／生片並扣除您的 API 餘額。\n（外部 Agent 送單仍受「人工核准 ON」保護，網頁端送單前也會先顯示美金報價確認。）",
          "Switch to LIVE paid mode?\n\nThis will call real Venice AI APIs for image/video generation and charge your balance.\n(External agent runs stay protected by Cost Guard ON, and web runs show a quote confirmation first.)"
        )
      );
      if (!ok) return;
    }
    try {
      await api.setProviderMode(next);
      await bootstrap();
      pushToast(
        next === "live" ? "warn" : "info",
        next === "live"
          ? t(
              "已切換至 LIVE 正式模式（Venice AI 真實生圖／生片就緒）",
              "Switched to LIVE mode (Venice AI live generation ready)"
            )
          : t(
              "已切換回 MOCK 零扣費安全測試模式",
              "Switched back to zero-cost MOCK sandbox mode"
            )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const activeProjectName =
    projects.find((p) => p.projectId === currentProjectId)?.name ||
    projectMeta?.name ||
    t("選擇專案", "Select Project");
  const activeEpisodeName = formatDefaultEpisodeName(
    episodes.find((e) => e.episodeId === currentEpisodeId)?.name,
    isEn
  );

  const veniceConnected = Boolean(veniceStatus?.configured ?? health?.veniceConfigured);
  const veniceUsd = veniceStatus?.account?.balances.USD;
  const renoiseBalance = (renoiseStatus?.account as { balance?: number } | undefined)?.balance;

  return (
    <div className="flex h-full w-full flex-col bg-obsidian text-ink overflow-hidden">
      {!embeddedInMobile && (
        <header className="z-40 flex h-12 shrink-0 items-center justify-between 2xl:grid 2xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] border-b border-stroke bg-surface px-2.5 sm:px-3 gap-1.5 sm:gap-2">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            {/* 左上角側面欄開關：一鍵切換專案／新增專案／建立與切換集數子畫布 */}
            <button
              type="button"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              title={t(
                "開啟側面欄（專案切換、新增專案、集數子畫布管理）",
                "Toggle sidebar (switch projects, create projects, manage episode canvases)"
              )}
              className={`inline-flex items-center gap-1.5 rounded-sm border px-2 py-1.5 text-xs transition-colors shrink-0 ${
                sidebarOpen
                  ? "border-gold bg-gold text-obsidian"
                  : "border-stroke bg-panel text-zinc-300 hover:border-gold-border hover:text-ink"
              }`}
            >
              <PanelLeft className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              title={t(
                "點擊切換專案或同一專案內的不同集數畫布",
                "Click to switch project or episode canvas"
              )}
              className="inline-flex items-center gap-1.5 chamfer-sm border border-stroke bg-panel px-2.5 py-1 text-xs text-ink hover:border-gold-border min-w-0 max-w-[210px] xl:max-w-[280px]"
            >
              <span className="h-1.5 w-1.5 bg-gold shrink-0" />
              <Clapperboard className="h-3.5 w-3.5 text-gold shrink-0" />
              <span className="truncate font-semibold">{activeProjectName}</span>
              <span className="text-zinc-500 font-mono-tech shrink-0">/</span>
              <span className="truncate font-medium text-gold">
                {activeEpisodeName}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
            </button>

            {/* 想法演變（暗金主強調入口） */}
            <button
              onClick={() => setIdeaModalOpen(true)}
              className={`inline-flex items-center gap-1.5 chamfer-sm px-2.5 py-1 text-xs font-semibold transition-colors shrink-0 whitespace-nowrap ${
                ideaModalOpen
                  ? "bg-gold text-obsidian"
                  : "border border-gold-border bg-gold/15 text-gold hover:bg-gold hover:text-obsidian"
              }`}
            >
              {hasActiveIdeaRun ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Lightbulb className="h-3.5 w-3.5" />
              )}
              <span>{t("想法演變", "Idea Lab")}</span>
              {hasPendingIdeaDiff && (
                <span className="rounded-sm bg-gold px-1.5 py-0.5 font-mono-tech text-[10px] font-bold text-obsidian">
                  DIFF
                </span>
              )}
            </button>

            <button
              onClick={() => setDrawerOpen(!drawerOpen)}
              className={`inline-flex items-center gap-1.5 chamfer-sm px-2.5 py-1 text-xs font-medium transition-colors shrink-0 whitespace-nowrap ${
                drawerOpen
                  ? "border border-gold bg-panel-high text-gold"
                  : "border border-stroke bg-panel text-zinc-300 hover:border-gold-border hover:text-ink"
              }`}
            >
              <Scissors className="h-3.5 w-3.5" />
              {t("復刻工作室", "Replicate")}
              {analyses.length > 0 && (
                <span className="bg-obsidian border border-stroke px-1.5 font-mono-tech text-[10px] text-gold">
                  {analyses.length}
                </span>
              )}
            </button>

            <button
              onClick={() => setTemplateModalOpen(true)}
              className="hidden lg:inline-flex items-center gap-1.5 chamfer-sm border border-stroke bg-panel px-2 py-1 text-xs font-medium text-zinc-300 hover:border-gold-border hover:text-ink transition-colors shrink-0 whitespace-nowrap"
            >
              <LayoutTemplate className="h-3.5 w-3.5 text-zinc-400" />
              {t("範本", "Templates")} ({templates.length})
            </button>

            <button
              type="button"
              onClick={() => setStyleModalOpen(true)}
              title={t(
                "選擇電影視覺風格與鏡頭語言預設（AI 編導將自動參照執行）",
                "Select film/anime visual styles & camera motions (synced to your AI agents)"
              )}
              className={`hidden lg:inline-flex items-center gap-1.5 chamfer-sm border px-2 py-1 text-xs font-medium transition-colors shrink-0 whitespace-nowrap ${
                activeStyle?.activeFilmLook || (activeStyle?.activeCameraStyles.length ?? 0) > 0
                  ? "border-gold-border bg-gold/15 text-gold hover:bg-gold hover:text-obsidian"
                  : "border-stroke bg-panel text-zinc-300 hover:border-gold-border hover:text-ink"
              }`}
            >
              <Palette className="h-3.5 w-3.5" />
              <span>{t("風格庫", "Styles")}</span>
              {(activeStyle?.activeFilmLook || (activeStyle?.activeCameraStyles.length ?? 0) > 0) && (
                <span className="h-1.5 w-1.5 rounded-full bg-gold" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setPlatformsModalOpen(true)}
              title={t("點擊查看雙平台實時餘額與連線設定", "View provider balances & OAuth connections")}
              className={`inline-flex items-center gap-1.5 chamfer-sm border px-2.5 py-1 text-xs font-medium transition-colors shrink-0 ${
                veniceConnected && renoiseStatus?.connected
                  ? "border-gold-border bg-panel text-gold hover:border-gold hover:bg-panel-high"
                  : "border-stroke bg-panel text-ink hover:border-gold-border hover:bg-panel-high"
              }`}
            >
              <CircularBalanceIcon
                veniceActive={veniceConnected}
                renoiseActive={Boolean(renoiseStatus?.connected)}
              />
              <span>{t("平台餘額", "Balances")}</span>
            </button>
          </div>

          {/* 畫面正中央 5 節點快速建立列（01-05 編號） */}
          <div className="hidden 2xl:flex 2xl:justify-self-center items-center chamfer-sm border border-stroke bg-obsidian p-0.5 text-[11px] shrink-0">
            <button
              onClick={() => void addQuickNode("asset")}
              className="inline-flex items-center gap-1 px-2 py-1 text-zinc-200 hover:bg-panel hover:text-ink border-r border-stroke"
            >
              <span className="font-mono-tech text-[10px] text-zinc-500">01</span>
              <ImageIcon className="h-3 w-3 text-zinc-300" />
              {t("素材", "Asset")}
            </button>
            <button
              onClick={() => void addQuickNode("prompt")}
              className="inline-flex items-center gap-1 px-2 py-1 text-gold hover:bg-panel border-r border-stroke"
            >
              <span className="font-mono-tech text-[10px] text-gold/80">02</span>
              <FileText className="h-3 w-3 text-gold" />
              {t("提示詞", "Prompt")}
            </button>
            <button
              onClick={() => void addQuickNode("camera_motion")}
              className="inline-flex items-center gap-1 px-2 py-1 text-gold-light hover:bg-panel border-r border-stroke"
              title={t("新增分鏡運鏡基準卡 (06·CAM)", "Add Camera Motion Reference Card (06·CAM)")}
            >
              <span className="font-mono-tech text-[10px] text-gold/80">06</span>
              <Video className="h-3 w-3 text-gold" />
              {t("運鏡", "Cam")}
            </button>
            <button
              onClick={() => void addQuickNode("image_gen")}
              className="inline-flex items-center gap-1 px-2 py-1 text-zinc-200 hover:bg-panel hover:text-ink border-r border-stroke"
            >
              <span className="font-mono-tech text-[10px] text-zinc-500">03</span>
              <Sparkles className="h-3 w-3 text-zinc-300" />
              {t("生圖", "Image")}
            </button>
            <button
              onClick={() => void addQuickNode("video_gen")}
              className="inline-flex items-center gap-1 px-2 py-1 text-gold hover:bg-panel border-r border-stroke"
            >
              <span className="font-mono-tech text-[10px] text-gold/80">04</span>
              <Film className="h-3 w-3 text-gold" />
              {t("生片", "Video")}
            </button>
            <button
              onClick={() => void addQuickNode("result")}
              className="inline-flex items-center gap-1 px-2 py-1 text-ink hover:bg-panel"
            >
              <span className="font-mono-tech text-[10px] text-zinc-400">05</span>
              <Layers className="h-3 w-3 text-gold" />
              {t("版本櫃", "Takes")}
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-xs shrink-0 2xl:justify-self-end">
            <button
              type="button"
              onClick={() => setProductionModalOpen(true, "composite")}
              title={t(
                "製片工坊：角色道具多圖合圖 ＆ 免費單集串片匯出 MP4",
                "Production Studio: Character+Prop Compositor & Zero-Cost FFmpeg Episode Assembler"
              )}
              className="hidden 2xl:inline-flex items-center gap-1.5 chamfer-sm border border-gold-border bg-gold/15 px-2.5 py-1 text-xs font-semibold text-gold hover:bg-gold hover:text-obsidian transition-colors shrink-0 whitespace-nowrap"
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span>{t("製片工坊", "Production")}</span>
            </button>

            {activeJobs.length > 0 && (
              <button
                type="button"
                onClick={() => setApprovalModalOpen(true)}
                title={t("點擊查看正在生成中的片段進度", "Click to inspect running clip progress")}
                className="group inline-flex items-center gap-1.5 chamfer-sm border border-gold bg-gold/15 px-2.5 py-1 font-medium text-gold-light hover:bg-gold hover:text-obsidian transition-colors"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin text-gold group-hover:text-obsidian transition-colors" />
                <span className="font-mono-tech text-[11px] font-bold">
                  {t("生成中", "Running")} ({activeJobs.length}) · {activeJobs[0].progressPct}%
                </span>
              </button>
            )}

            <button
              onClick={() => setApprovalModalOpen(true)}
              className={`inline-flex items-center gap-1.5 chamfer-sm px-2.5 py-1 font-medium transition-all ${
                pendingApprovals.length > 0
                  ? "bg-gold text-obsidian font-bold gold-border-glow"
                  : "border border-stroke bg-panel text-zinc-300 hover:border-gold-border hover:text-ink"
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              {t("待審核", "Approvals")} ({pendingApprovals.length})
            </button>

            <button
              onClick={() => void toggleApprovalGuard()}
              title={t(
                "切換：外部 Agent 送出 run_node 時是否須先經人工核准",
                "Toggle whether paid agent runs require human approval first"
              )}
              className={`hidden xl:inline-flex items-center gap-1.5 chamfer-sm border px-2 py-1 text-[11px] ${
                projectMeta?.settings.requireApprovalForPaidRuns
                  ? "border-stroke bg-panel text-ink hover:border-gold-border"
                  : "border-gold-border bg-gold/15 text-gold-light"
              }`}
            >
              <ShieldCheck
                className={`h-3.5 w-3.5 ${
                  projectMeta?.settings.requireApprovalForPaidRuns ? "text-gold" : "text-gold-light"
                }`}
              />
              {projectMeta?.settings.requireApprovalForPaidRuns
                ? t("人工核准 ON", "Cost Guard ON")
                : t("自動執行", "Auto Run")}
            </button>

            <button
              onClick={() => void toggleProviderMode()}
              title={t(
                "點擊切換：MOCK 零扣費測試模式 ↔ LIVE 正式扣費模式",
                "Toggle zero-cost MOCK sandbox ↔ LIVE paid API mode"
              )}
              className={`chamfer-sm px-2.5 py-1 font-mono-tech text-[11px] uppercase transition-colors border inline-flex items-center gap-1.5 ${
                health?.providerMode === "live"
                  ? "bg-panel text-ink border-stroke hover:border-gold-border"
                  : "bg-panel text-zinc-400 border-stroke hover:border-gold-border"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  health?.providerMode === "live" ? "bg-signal" : "bg-zinc-500"
                }`}
              />
              {health?.providerMode === "live" ? "LIVE" : "MOCK"}
            </button>

            <button
              type="button"
              onClick={toggleUiLang}
              title={t("切換為英文介面 (English)", "Switch to Traditional Chinese (繁體中文)")}
              className="chamfer-sm border border-stroke bg-panel px-2 py-1.5 font-mono-tech text-[11px] font-semibold text-gold hover:border-gold-border transition-colors"
            >
              {lang === "en" ? "繁中" : "EN"}
            </button>

            <button
              type="button"
              onClick={toggleUiTheme}
              title={
                uiTheme === "dark"
                  ? t("切換至淺白暗金模式（Light Mode）", "Switch to Light Alabaster Gold")
                  : t("切換至深黑暗金模式（Dark Mode）", "Switch to Dark Obsidian Gold")
              }
              className="chamfer-sm inline-flex items-center gap-1 border border-stroke bg-panel px-2 py-1.5 text-zinc-300 hover:border-gold-border hover:text-gold transition-colors"
            >
              {uiTheme === "dark" ? (
                <Sun className="h-3.5 w-3.5 text-gold" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-gold" />
              )}
              <span className="hidden xl:inline text-[11px] font-medium">
                {uiTheme === "dark" ? t("淺白", "Light") : t("深黑", "Dark")}
              </span>
            </button>

            <button
              onClick={() => setDisplayMode("mobile")}
              title={t("切換為專屬行動流視圖（MobileShell）", "Switch to Mobile Director View")}
              className="chamfer-sm border border-stroke bg-panel p-1.5 text-zinc-400 hover:border-gold-border hover:text-ink"
            >
              <Smartphone className="h-3.5 w-3.5" />
            </button>

            <div
              className="inline-flex items-center gap-1 rounded-sm border border-stroke bg-panel px-2 py-1 font-mono-tech text-[11px] text-gold"
              title={lastSyncNotice || t("SSE 即時同步狀態", "SSE live sync status")}
            >
              <Radio
                className={`h-3 w-3 ${sseConnected ? "text-gold" : "text-signal"}`}
              />
              <span>#{revision}</span>
            </div>

            <button
              onClick={() => void refreshProject(undefined, false)}
              title={t("手動刷新專案", "Refresh project")}
              className="rounded-sm border border-stroke bg-panel p-1.5 text-zinc-400 hover:border-gold-border hover:text-ink"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>
      )}

      {!embeddedInMobile && (
        <ActiveJobsStatusBar onOpenProgress={() => setApprovalModalOpen(true)} />
      )}

      <main className="relative flex-1 min-h-0 w-full bg-obsidian overflow-hidden">
        {/* 三層 GPU 景深視差背景（跟隨畫布平移與指標微傾） */}
        <ParallaxBackdrop viewportRef={viewportRef} />

        <div
          ref={canvasWrapRef}
          className={`absolute inset-0 z-10 ${handZoomMode ? "fsc-hand-zoom-mode" : ""}`}
        >
          <ReactFlow
            nodes={visibleRfNodes}
            edges={rfEdges}
            nodeTypes={studioNodeTypes}
            edgeTypes={studioEdgeTypes}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onEdgeClick={handleEdgeClick}
            onNodesDelete={handleNodesDelete}
            onNodeDragStop={handleNodeDragStop}
            onConnect={handleConnect}
            onEdgesDelete={handleEdgesDelete}
            onMove={(_evt, vp) => {
              viewportRef.current = vp;
            }}
            onNodeClick={(_e, n) => {
              if (!handZoomMode) {
                setSelectedNodeId(n.id);
                setSelectedEdgeIds((prev) => (prev.length === 0 ? prev : []));
              }
            }}
            onPaneClick={() => {
              setSelectedNodeId(null);
              setSelectedEdgeIds((prev) => (prev.length === 0 ? prev : []));
            }}
            fitView
            minZoom={0.15}
            maxZoom={2.5}
            zoomOnPinch
            panOnDrag
            preventScrolling
            zoomOnDoubleClick={!handZoomMode}
            colorMode={uiTheme}
            style={{ background: "transparent" }}
            deleteKeyCode={["Backspace", "Delete"]}
          >
            <Controls>
              <ControlButton
                onClick={toggleHandZoomMode}
                title={
                  handZoomMode
                    ? t(
                        "退出抓手雙指縮放模式（返回點選與編輯節點）",
                        "Exit Hand & Pinch-Zoom Mode (back to Edit)"
                      )
                    : t(
                        "抓手雙指縮放模式（可用雙指放大縮小、單指拖曳畫布，不誤拉節點）",
                        "Hand & Pinch-Zoom Mode (pinch to zoom & drag to pan safely)"
                      )
                }
                aria-label={
                  handZoomMode
                    ? t("退出抓手雙指縮放模式", "Exit Hand & Pinch-Zoom Mode")
                    : t("開啟抓手雙指縮放模式", "Enable Hand & Pinch-Zoom Mode")
                }
                aria-pressed={handZoomMode}
                className={`fsc-hand-btn${handZoomMode ? " fsc-hand-active" : ""}`}
              >
                <Hand />
              </ControlButton>
            </Controls>
            <MiniMap
              nodeColor={(n) => {
                const isLight = uiTheme === "light";
                if (n.type === "asset") return isLight ? "#27272D" : "#E4E4E7";
                if (n.type === "prompt") return isLight ? "#8A6B2D" : "#B3924D";
                if (n.type === "camera_motion") return isLight ? "#A58C59" : "#D4BA82";
                if (n.type === "image_gen") return isLight ? "#767680" : "#9696A0";
                if (n.type === "video_gen") return isLight ? "#644C1D" : "#8A6D32";
                return isLight ? "#141417" : "#CCB074";
              }}
              maskColor={uiTheme === "light" ? "rgba(243,243,241,0.78)" : "rgba(10,10,12,0.78)"}
            />
          </ReactFlow>
        </div>

        {/* 運鏡折疊卡表（預設折疊於畫布左上角，不讓大量 06·CAM 卡片佔滿畫布；點開可查看／預覽／編輯／切換上畫布） */}
        {!handZoomMode && <CameraCardsDeckPanel />}

        {/* 抓手雙指縮放模式浮動狀態膠囊 */}
        {handZoomMode && (
          <div
            data-hand-banner="true"
            className="pointer-events-auto absolute top-3 left-1/2 z-20 -translate-x-1/2 flex items-center gap-2 chamfer-sm border border-gold bg-surface/95 px-3 py-1.5 text-xs text-ink shadow-xl backdrop-blur max-w-[92vw]"
          >
            <Hand className="h-3.5 w-3.5 shrink-0 text-gold" />
            <span className="truncate font-medium">
              {t(
                "抓手縮放中：雙指放大縮小・單指拖曳畫布",
                "Hand Mode: Pinch to zoom · Drag to pan"
              )}
            </span>
            <button
              type="button"
              onClick={() => setHandZoomMode(false)}
              className="chamfer-sm bg-gold px-3 py-1.5 min-h-[36px] md:min-h-0 md:px-2.5 md:py-1 text-xs md:text-[11px] font-bold text-obsidian hover:bg-gold-light shrink-0 transition-colors"
            >
              {t("完成", "Done")}
            </button>
          </div>
        )}

        {/* 選中連線時的浮動刪除操作條（支援觸控裝置與批次刪線，與 Backspace/Delete 同步） */}
        {selectedEdgeIds.length > 0 && !handZoomMode && (
          <div
            data-edge-selection-bar="true"
            className="pointer-events-auto absolute bottom-20 md:bottom-4 left-1/2 z-20 -translate-x-1/2 flex items-center gap-2 chamfer-sm border border-gold-border bg-surface/95 px-3 py-1.5 text-xs text-ink shadow-xl backdrop-blur max-w-[92vw]"
          >
            <span className="font-mono-tech text-[11px] font-semibold text-gold whitespace-nowrap">
              {t(
                `已選 ${selectedEdgeIds.length} 條連線`,
                `${selectedEdgeIds.length} connection${selectedEdgeIds.length > 1 ? "s" : ""} selected`
              )}
            </span>
            <span className="h-3.5 w-px bg-stroke shrink-0" aria-hidden="true" />
            <button
              type="button"
              onClick={() => void deleteEdgeIdsSafe(selectedEdgeIds)}
              title={t(
                "刪除選取的連線（或按 Backspace / Delete）",
                "Delete selected connection(s) (or press Backspace / Delete)"
              )}
              className="inline-flex items-center gap-1 chamfer-sm bg-signal px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-signal-bright transition-colors shrink-0 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              <span>{t("刪除連線", "Delete")}</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedEdgeIds([])}
              className="inline-flex items-center chamfer-sm border border-stroke bg-panel px-2 py-1 text-[11px] font-medium text-zinc-300 hover:border-gold-border hover:text-ink transition-colors shrink-0 whitespace-nowrap"
            >
              {t("取消", "Cancel")}
            </button>
          </div>
        )}

        {/* 空畫布引導浮層（黑白灰 × 拉絲暗金多層視差傾斜卡） */}
        {nodes.length === 0 && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-4">
            <ParallaxTiltCard className="pointer-events-auto max-w-md chamfer-card border border-gold-border bg-surface/95 p-6 text-center shadow-2xl backdrop-blur gold-border-glow">
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center chamfer-sm border border-gold-border bg-gold/15 text-gold">
                <Lightbulb className="h-5 w-5" />
              </div>
              <div className="font-mono-tech text-[10px] tracking-widest text-gold uppercase">
                SYS // MONOCHROME GOLD ATELIER
              </div>
              <h2 className="mt-1 text-base font-semibold text-ink">
                {t("空白無限畫布已就緒", "Infinite Node Canvas Ready")}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                {t(
                  "可從「想法演變」把草稿一步步演進為正文、劇本、分鏡與完整提示詞，或打開「復刻工作室」拉片展開節點鏈。",
                  "Start in Idea Lab to evolve rough notes into storyboards & prompts, load a one-click filmmaking template, or analyze a reference video in Replication."
                )}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  onClick={() => setIdeaModalOpen(true)}
                  className="chamfer-sm bg-gold px-3.5 py-2 text-xs font-bold text-obsidian hover:bg-gold-light transition-colors"
                >
                  {t("開啟想法演變", "Open Idea Lab")}
                </button>
                <button
                  onClick={() => setTemplateModalOpen(true)}
                  className="chamfer-sm border border-gold-border bg-panel px-3.5 py-2 text-xs font-semibold text-gold hover:bg-panel-high transition-colors"
                >
                  {t("一鍵載入範本", "Load Template")}
                </button>
                <button
                  onClick={() => setDrawerOpen(true)}
                  className="chamfer-sm border border-stroke bg-panel px-3.5 py-2 text-xs font-medium text-zinc-200 hover:border-gold-border hover:text-ink transition-colors"
                >
                  {t("開啟復刻工作室", "Open Replication")}
                </button>
              </div>
            </ParallaxTiltCard>
          </div>
        )}

        <ReplicationDrawer />
        <InspectorPanel />
        <ApprovalModal />
        <TemplateLibraryModal />
        {!embeddedInMobile && (
          <IdeaEvolutionModal
            displayVariant="modal"
            onExportedToCanvas={() => {
              setTimeout(() => void fitView({ padding: 0.2, duration: 350 }), 180);
            }}
          />
        )}
      </main>
    </div>
  );
}

export default function DesktopCanvasView(props: DesktopCanvasViewProps) {
  return (
    <ReactFlowProvider>
      <DesktopCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
