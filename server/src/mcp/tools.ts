import fsp from "node:fs/promises";
import path from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z, ZodError } from "zod";
import {
  AgentEngineIdSchema,
  AssembleEpisodeRequestSchema,
  AssetRoleSchema,
  CanvasEdgeSchema,
  CanvasNodeSchema,
  CompositeQuoteRequestSchema,
  CompositeRunRequestSchema,
  HttpExternalUrlSchema,
  IdeaStageSchema,
  KeyframeGenerateRequestSchema,
  KeyframeQuoteRequestSchema,
  RenoiseSubjectKindSchema,
  StudioError,
} from "@studio/shared";
import {
  buildCameraNodesForPrompt,
  collectPendingCameraChanges,
  findLinkedCameraCardsForPrompt,
  type PendingCameraChangeSummary,
} from "../core/cameraCardsHelper.js";
import {
  enrichJobsWithContinuity,
  resolveJobContinuityContext,
} from "../core/continuityResolver.js";
import { sanitizeClientErrorMessage } from "../core/errorSanitize.js";
import type { ProductionService } from "../core/productionService.js";
import type { RouteDeps } from "../routes/api.js";
import {
  exportIdeaPromptsToCanvas,
  PatchIdeaStageBodySchema,
  patchIdeaStageCore,
} from "../routes/ideaApi.js";

export interface McpServerDeps extends RouteDeps {
  productionService?: ProductionService;
}

const ASPECT_RATIO_ENUM = ["21:9", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "1:1"];

/**
 * 26 個精簡核心 MCP 工具的標準 JSON Schema 定義（原 13 支＋想法演變 6 支＋電影風格與鏡頭語言 2 支＋進階製片三件套 5 支，供 Streamable HTTP 與 stdio Proxy 共用）
 */
export const STUDIO_MCP_TOOLS: Tool[] = [
  {
    name: "list_projects",
    description: "列出工作台內所有專案及其最新畫布版本 (revision)",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_project",
    description: "建立新專案（自動初始化四層標準結構與空白畫布）",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "專案名稱" },
        projectId: { type: "string", description: "選填自訂 ID" },
        defaultAspectRatio: { type: "string", description: "預設畫幅比例（如 21:9 / 16:9）" },
        requireApprovalForPaidRuns: { type: "boolean", description: "是否開啟人工核准才扣費" },
      },
      required: ["name"],
    },
  },
  {
    name: "get_project_state",
    description:
      "讀取專案總覽、最新 revision、跨集數待改運鏡標注（pendingCameraChanges）、待審核扣費佇列（含零費用前後鏡 continuityContext）、執行中任務與 manifest.json",
    inputSchema: {
      type: "object",
      properties: { projectId: { type: "string" } },
      required: ["projectId"],
    },
  },
  {
    name: "get_canvas",
    description:
      "讀取專案無限畫布（可指定 episodeId 集數子畫布）完整節點、邊、待改運鏡清單 pendingCameraChanges 與當前樂觀鎖 revision（寫入前必呼叫）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        episodeId: { type: "string", description: "選填集數子畫布 ID（未填則讀預設主畫布）" },
        summaryOnly: { type: "boolean", description: "設為 true 時截斷長提示詞以節省 Token" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "upsert_nodes",
    description:
      "批次新增或更新畫布節點（必帶 expectedRevision 樂觀鎖；可指定 episodeId 寫入特定集數子畫布；提示詞異動會自動保存前一版與當時 06·CAM 運鏡快照供隨時還原）。支援 6 種節點：asset/prompt/camera_motion/image_gen/video_gen/result。若完成使用者標注的運鏡改詞，請傳入 changeReason 與 markCameraChangeSyncedIds，即可原子清除待改標注並鎖定新基準。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        episodeId: { type: "string", description: "選填集數子畫布 ID（未填則寫入預設主畫布）" },
        expectedRevision: { type: "integer", minimum: 1 },
        nodes: { type: "array", items: { type: "object" } },
        deleteNodeIds: { type: "array", items: { type: "string" } },
        autoAttachCameraCards: {
          type: "boolean",
          description:
            "選填；推送多鏡提示詞且未附帶 camera_motion 時預設自動拆解補掛 06·CAM 運鏡基準卡（傳 true 可連單鏡一併補掛，傳 false 關閉）",
        },
        changeReason: {
          type: "string",
          description: "選填；本次提示詞修改摘要（寫入歷史版本紀錄供前後對比，例：SH02 改為 180° 環繞）",
        },
        markCameraChangeSyncedIds: {
          type: "array",
          items: { type: "string" },
          description: "選填；本次已同步修正提示詞完成的 camera_motion 節點 ID 清單（原子解除 pendingPromptSync 並更新基準）",
        },
        updatedBy: { type: "string" },
      },
      required: ["projectId", "expectedRevision"],
    },
  },
  {
    name: "connect_edges",
    description:
      "批次建立或刪除節點連線（必帶 expectedRevision 樂觀鎖；可指定 episodeId；支援 prompt / camera_ref / first_frame / end_frame / ref_images / ref_videos / ref_audios / takes_in 插槽）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        episodeId: { type: "string", description: "選填集數子畫布 ID" },
        expectedRevision: { type: "integer", minimum: 1 },
        edges: { type: "array", items: { type: "object" } },
        deleteEdgeIds: { type: "array", items: { type: "string" } },
        updatedBy: { type: "string" },
      },
      required: ["projectId", "expectedRevision"],
    },
  },
  {
    name: "import_asset",
    description: "從主機白名單目錄匯入參考圖/片/音訊至 02_人設與場景資產，並可選擇同步掛載為畫布資產節點",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        expectedRevision: { type: "integer", minimum: 1 },
        sourcePath: { type: "string" },
        label: { type: "string" },
        assetRole: {
          type: "string",
          enum: ["character", "scene", "prop", "style", "audio", "reference_video", "other"],
        },
        assetCode: { type: "string", description: "例如 C01 / P01 / S05 / A02" },
        renoiseMaterialId: { type: "string", description: "例如 material:100001" },
        addToCanvas: { type: "boolean" },
        updatedBy: { type: "string" },
      },
      required: ["projectId", "sourcePath"],
    },
  },
  {
    name: "analyze_reference_video",
    description: "復刻拉片拆解：下載影片連結或匯入本機 .mp4，執行 FFmpeg 切鏡偵測、抽 1:1 關鍵幀、打包 2x2 拼圖並分離音軌",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        sourceUrl: { type: "string" },
        localVideoPath: { type: "string" },
        sceneThreshold: { type: "number" },
        minShotDurationSec: { type: "number" },
        maxShots: { type: "integer" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "build_canvas_from_analysis",
    description: "一鍵將拉片拆解結果轉換為畫布上的可編輯節點鏈（只建結構與節奏，不竄改劇情與台詞順序）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        expectedRevision: { type: "integer", minimum: 1 },
        analysisId: { type: "string" },
        shotIndices: { type: "array", items: { type: "integer" } },
        includeImageNodes: { type: "boolean" },
        includeVideoNodes: { type: "boolean" },
        defaultVideoPresetId: { type: "string" },
        defaultImagePresetId: { type: "string" },
        updatedBy: { type: "string" },
      },
      required: ["projectId", "expectedRevision", "analysisId"],
    },
  },
  {
    name: "quote_generation",
    description: "對指定生圖或生片節點進行 dry-run 報價試算與參數防呆檢查（絕不扣款，可指定 episodeId）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        episodeId: { type: "string", description: "選填集數子畫布 ID" },
        nodeId: { type: "string" },
      },
      required: ["projectId", "nodeId"],
    },
  },
  {
    name: "run_node",
    description: "送出節點生成任務；若開啟人工扣費審核，預設僅進入網頁端待審核佇列 (AWAITING_APPROVAL)，等使用者核准才扣款（可指定 episodeId）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        episodeId: { type: "string", description: "選填集數子畫布 ID" },
        nodeId: { type: "string" },
        dryRun: { type: "boolean" },
        note: { type: "string" },
        requestedBy: { type: "string" },
      },
      required: ["projectId", "nodeId"],
    },
  },
  {
    name: "get_job_status",
    description: "查詢指定任務的執行狀態、進度百分比、審核結果、成品路徑與待審核前後鏡 continuityContext",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        jobId: { type: "string" },
      },
      required: ["projectId", "jobId"],
    },
  },
  {
    name: "get_media_path",
    description: "取得成品 take、資產或拉片結果的主機絕對路徑與 HTTP 串流網址（跨機 Agent 可帶 includeBase64Thumb）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        nodeId: { type: "string" },
        takeId: { type: "string" },
        analysisId: { type: "string" },
        includeBase64Thumb: { type: "boolean" },
      },
      required: ["projectId"],
    },
  },
  // === Phase 4B 追加：6 支想法演變（Idea Evolution）核心工具 ===
  {
    name: "list_ideas",
    description: "列出專案內所有「想法演變」演變單摘要、目前四階段版本號與待驗收提案狀態",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "get_idea_bundle",
    description: "讀取指定演變單完整資料（meta、正文/劇本/分鏡/完整提示詞最新版、待審核提案與近期執行紀錄）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        ideaId: { type: "string" },
      },
      required: ["projectId", "ideaId"],
    },
  },
  {
    name: "create_idea",
    description: "在指定專案建立新的「想法演變」演變單（可選綁定特定集數畫布 episodeId）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        title: { type: "string", description: "演變單標題（例如 EP01 荒宅截殺）" },
        episodeId: { type: "string", description: "選填集數子畫布 ID" },
      },
      required: ["projectId", "title"],
    },
  },
  {
    name: "patch_idea_stage",
    description:
      "修補演變單指定階段內容（必帶 expectedIdeaRevision 樂觀鎖；分鏡嚴守已鎖定鏡 🔒 硬保護與自動水合，提示詞手改自動重跑 Linter）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        ideaId: { type: "string" },
        stage: { type: "string", enum: ["prose", "script", "storyboard", "prompts"] },
        expectedIdeaRevision: { type: "integer", minimum: 1 },
        text: { type: "string", description: "prose / script 階段之輸出正文（等同 outputText）" },
        outputText: { type: "string", description: "prose / script 階段之輸出正文（等同 text）" },
        inputSource: { type: "string", enum: ["upstream", "paste", "file"] },
        inputFilePath: { type: "string" },
        inputDraftText: { type: "string" },
        storyboardPatch: {
          type: "object",
          description: "storyboard 局部修補（shotUpdates/clipUpdates/addClip/deleteClipId/addShot/deleteShotId/styleBiblePatch）",
        },
        promptEdit: {
          type: "object",
          description: "prompts 階段單 Clip 提示詞手動修訂（{ clipId, compiledPrompt }）",
        },
        stageParamsPatch: {
          type: "object",
          description: "選填局部更新該階段編導參數（如集數 episodeLabel、畫幅 aspectRatio、目標片長 targetDurationSec 與平台偏好）",
        },
        summary: { type: "string" },
        author: { type: "string" },
      },
      required: ["projectId", "ideaId", "stage", "expectedIdeaRevision"],
    },
  },
  {
    name: "run_idea_stage",
    description:
      "派發指定階段給文字 AI 編導引擎（預設 OpenAI-Compatible API，或選配本機 CLI Agent）執行純文字編導（不扣生圖/生片積分，遵守 Single-Flight 互斥鎖）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        ideaId: { type: "string" },
        stage: { type: "string", enum: ["prose", "script", "storyboard", "prompts"] },
        engine: { type: "string", enum: ["openai_compatible", "hermes", "agy"] },
        kind: { type: "string", enum: ["generate", "revise_storyboard", "compile_prompts"] },
        model: { type: "string" },
        profile: { type: "string" },
        inputSource: { type: "string", enum: ["upstream", "paste", "file"] },
        inputFilePath: {
          type: "string",
          description: "當 inputSource 為 file 時，指定專案內 03_劇本與分鏡交接單 目錄下的相對檔案路徑",
        },
        inputText: { type: "string" },
        globalComment: { type: "string" },
        shotComments: {
          type: "object",
          additionalProperties: { type: "string" },
        },
        clipIds: { type: "array", items: { type: "string" } },
      },
      required: ["projectId", "ideaId", "stage", "engine"],
    },
  },
  {
    name: "export_idea_prompts_to_canvas",
    description:
      "將 Stage 4 完整提示詞以單向不可變快照展開為畫布節點鏈（必帶主畫布 expectedRevision；原樣透傳零改寫、零自動扣費）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        ideaId: { type: "string" },
        expectedRevision: { type: "integer", minimum: 1 },
        episodeId: { type: "string" },
        clipIds: { type: "array", items: { type: "string" }, minItems: 1 },
        updatedBy: { type: "string" },
      },
      required: ["projectId", "ideaId", "expectedRevision", "clipIds"],
    },
  },
  // === 電影風格 × 鏡頭語言視覺預覽庫：2 支全鏈路風格工具 ===
  {
    name: "list_style_presets",
    description:
      "列出全部 34 套視覺風格（16 套實拍電影 ＋ 12 套日系/國風 2D 動漫含水墨、彩墨民俗繪本與彩色國風 ＋ 6 套 3D 國漫與風格化動畫）與 32 種鏡頭／運鏡語言預設（含情緒體感、適用拍點與中英雙語物理運鏡詞）；若提供 projectId 將同時回傳該專案已鎖定之 activeStyle 與自訂風格",
    inputSchema: {
      type: "object",
      properties: {
        projectId: {
          type: "string",
          description: "選填專案 ID；提供時一併回傳該專案當前鎖定之 activeStyle",
        },
      },
    },
  },
  {
    name: "set_project_style",
    description:
      "更新並鎖定專案的電影視覺風格（filmLookId）、最多 5 種鏡頭語言（cameraStyleIds）與導演額外備註（customDirectorNote），供 AI 編導引擎後續全鏈路自動參照",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        filmLookId: {
          type: ["string", "null"],
          description: "電影風格 ID（傳 null 可解除鎖定）",
        },
        cameraStyleIds: {
          type: "array",
          items: { type: "string" },
          maxItems: 5,
          description: "最多 5 種鏡頭／運鏡語言 ID",
        },
        customDirectorNote: {
          type: "string",
          description: "額外導演視覺備註（最多 800 字）",
        },
      },
      required: ["projectId"],
    },
  },
  // === Phase 5 進階製片三件套：5 支視覺首幀／FFmpeg 單集串片／角色道具多圖合圖工具 ===
  {
    name: "generate_shot_keyframes",
    description:
      "為想法演變分鏡（Storyboard）指定鏡次免費試算報價或生成視覺首幀預演圖（支援 8 種原生畫幅比例自選，自動融合已鎖定電影／動漫風格與鏡頭語言；設 dryRun:true 僅試算報價與預覽提示詞、絕不扣費）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        ideaId: { type: "string" },
        shotIds: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 12,
          description: "欲試算或生成首幀的分鏡 shotId 清單（最多 12 鏡）",
        },
        aspectRatio: {
          type: "string",
          enum: ASPECT_RATIO_ENUM,
          description: "生圖畫幅比例（支援 21:9/16:9/9:16/4:3/3:4/3:2/2:3/1:1，預設 21:9）",
        },
        provider: {
          type: "string",
          enum: ["renoise", "venice"],
          description: "生圖引擎平台（renoise 或 venice，預設 renoise）",
        },
        modelId: { type: "string", description: "選填指定模型 ID" },
        resolution: {
          type: "string",
          enum: ["1k", "2k"],
          description: "生圖解析度（1k 或 2k，預設 1k）",
        },
        includeMatchedRefs: {
          type: "boolean",
          description: "是否自動帶入該鏡綁定資產參考圖（預設 true）",
        },
        customPrompts: {
          type: "object",
          additionalProperties: { type: "string" },
          description: "選填單鏡覆寫提示詞對照表（key 為 shotId）",
        },
        expectedIdeaRevision: {
          type: "integer",
          minimum: 1,
          description: "選填演變單樂觀鎖版本號",
        },
        dryRun: {
          type: "boolean",
          description: "設為 true 時僅免費試算報價與預覽編譯提示詞，絕不觸發付費生成（預設 false）",
        },
      },
      required: ["projectId", "ideaId", "shotIds"],
    },
  },
  {
    name: "assemble_episode_video",
    description:
      "使用本機 FFmpeg 將多段影片 Take 正規化並一鍵串片匯出為完整單集 MP4（全程零 API 扣費，無音軌自動補靜音，支援硬切／黑場淡入淡出／平滑疊化）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        title: { type: "string", description: "完整單集成片標題（1–120 字）" },
        episodeId: { type: "string", description: "選填所屬集數 ID" },
        clips: {
          type: "array",
          minItems: 1,
          maxItems: 40,
          description: "依時間軸排序之影片片段清單",
          items: {
            type: "object",
            properties: {
              nodeId: { type: "string" },
              takeId: { type: "string" },
              episodeId: { type: "string" },
              label: { type: "string" },
            },
            required: ["nodeId", "takeId"],
          },
        },
        transition: {
          type: "string",
          enum: ["hard_cut", "fade_black", "crossfade"],
          description: "切鏡轉場模式（預設 hard_cut）",
        },
        transitionSec: {
          type: "number",
          minimum: 0.1,
          maximum: 1.5,
          description: "轉場秒數（0.1–1.5，預設 0.35）",
        },
        targetAspectRatio: {
          type: "string",
          enum: ["match_first", "21:9", "16:9", "9:16"],
          description: "目標畫幅比例（預設 match_first 跟隨首段）",
        },
        targetResolution: {
          type: "string",
          enum: ["match_first", "1080p", "720p"],
          description: "目標輸出解析度（預設 match_first 跟隨首段）",
        },
      },
      required: ["projectId", "title", "clips"],
    },
  },
  {
    name: "list_episode_assemblies",
    description: "列出專案所有已透過 FFmpeg 串片匯出的完整單集 MP4 成片清單（含時長、檔案大小、播放與下載網址）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
      },
      required: ["projectId"],
    },
  },
  {
    name: "list_renoise_subjects",
    description: "查詢 Renoise 雲端角色庫（character）或產品／道具庫（product）清單（含 @subject 參考碼與附圖 @material ID）",
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["character", "product"],
          description: "選填篩選類型（character 或 product）",
        },
        query: { type: "string", description: "選填搜尋關鍵字" },
        limit: { type: "integer", minimum: 1, maximum: 20, description: "選填最多回傳筆數（1–20，對齊 Renoise 官方上限）" },
      },
    },
  },
  {
    name: "composite_character_prop",
    description:
      "角色＋服裝＋招牌道具多圖合成定妝（混選 1–4 張 Renoise 角色／產品庫與本機專案資產合成單張定妝圖；支援 8 種畫幅比例、dryRun:true 免費報價，生成後自動入庫至專案 manifest，並可鋪上畫布與雙向寫回 Renoise 庫）",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        slots: {
          type: "array",
          minItems: 1,
          maxItems: 4,
          description: "1–4 個參考圖槽位（可混選 Renoise subject/material 與本機專案資產）",
          items: {
            type: "object",
            properties: {
              slotRole: {
                type: "string",
                enum: ["character", "costume", "prop", "scene"],
              },
              source: {
                type: "string",
                enum: ["renoise_subject", "renoise_material", "vps_asset"],
              },
              label: { type: "string" },
              renoiseMaterialId: { type: "string" },
              renoiseSubjectRef: { type: "string" },
              localAssetId: { type: "string" },
            },
            required: ["source"],
          },
        },
        prompt: { type: "string", description: "角色與道具合成提示詞（1–3000 字）" },
        aspectRatio: {
          type: "string",
          enum: ASPECT_RATIO_ENUM,
          description: "輸出畫幅比例（預設 3:4）",
        },
        provider: {
          type: "string",
          enum: ["renoise", "venice"],
          description: "生圖平台（renoise 或 venice，預設 renoise）",
        },
        modelId: { type: "string" },
        resolution: { type: "string", enum: ["1k", "2k"] },
        outputName: { type: "string", description: "輸出資產名稱（預設「合圖角色定妝」）" },
        saveAssetRole: {
          type: "string",
          enum: ["character", "prop", "scene"],
          description: "註冊回專案資產庫的分類（預設 character）",
        },
        addToCanvas: { type: "boolean", description: "是否自動鋪上畫布（預設 true）" },
        episodeId: { type: "string", description: "選填目標集數子畫布 ID" },
        renoiseSubjectAction: {
          type: "string",
          enum: ["none", "create", "append_photos"],
          description: "是否雙向寫回 Renoise 角色／產品庫（預設 none）",
        },
        renoiseSubjectKind: { type: "string", enum: ["character", "product"] },
        renoiseSubjectRef: {
          type: "string",
          description: "append_photos 模式欲追加附圖的既有 Renoise subject ref",
        },
        renoiseSubjectDescription: { type: "string", description: "寫回 Renoise 時的描述說明" },
        dryRun: {
          type: "boolean",
          description: "設為 true 時僅免費試算報價，絕不觸發付費合成（預設 false）",
        },
      },
      required: ["projectId", "slots", "prompt"],
    },
  },
];

function okJson(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

function errJson(err: unknown, extraPaths: string[] = []) {
  const payload =
    err instanceof StudioError
      ? err.toJSON()
      : err instanceof ZodError
      ? {
          error: {
            code: "VALIDATION_ERROR",
            message: "參數格式驗證失敗",
            details: { issues: err.issues },
          },
        }
      : {
          error: {
            code: "INTERNAL_ERROR",
            message: sanitizeClientErrorMessage(err, extraPaths),
          },
        };
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

const STUDIO_MCP_TOOL_ALLOWED_KEYS = new Map<string, Set<string>>(
  STUDIO_MCP_TOOLS.map((tool) => [
    tool.name,
    new Set(
      Object.keys(
        ((tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {})
      )
    ),
  ])
);

function assertStrictToolArguments(toolName: string, raw: Record<string, unknown>): void {
  const allowed = STUDIO_MCP_TOOL_ALLOWED_KEYS.get(toolName);
  if (!allowed) {
    throw new StudioError("NOT_FOUND", `未知的 MCP 工具：${toolName}`, 404);
  }
  const unknownKeys = Object.keys(raw).filter((key) => !allowed.has(key));
  if (unknownKeys.length > 0) {
    const allowedList = Array.from(allowed);
    throw new StudioError(
      "VALIDATION_ERROR",
      `工具 ${toolName} 收到未識別參數：${unknownKeys.join(", ")}。允許的參數：${
        allowedList.length > 0 ? allowedList.join(", ") : "(無)"
      }`,
      400,
      {
        tool: toolName,
        unknownKeys,
        allowedKeys: allowedList,
      }
    );
  }
}

/**
 * 建立低開銷原生 MCP Server（避開高層 Zod 泛型展開，同時維持 100% 執行期 Zod 嚴格驗證）
 */
export function createStudioMcpServer(deps: McpServerDeps): Server {
  const { store, replication, jobRunner, ideaStore, agentRunManager, productionService } = deps;
  const requireIdeaStore = () => {
    if (!ideaStore) {
      throw new StudioError("INTERNAL_ERROR", "想法演變儲存模組尚未掛載至 MCP 伺服器", 500);
    }
    return ideaStore;
  };
  const requireAgentRunManager = () => {
    if (!agentRunManager) {
      throw new StudioError("INTERNAL_ERROR", "想法演變雙引擎調度器尚未掛載至 MCP 伺服器", 500);
    }
    return agentRunManager;
  };
  const requireProductionService = () => {
    if (!productionService) {
      throw new StudioError("INTERNAL_ERROR", "進階製片引擎尚未掛載至 MCP 伺服器", 500);
    }
    return productionService;
  };
  const server = new Server(
    { name: "studio-canvas-mcp", version: "0.1.6" },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: STUDIO_MCP_TOOLS,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const rawArg = request.params.arguments;
    if (
      rawArg !== undefined &&
      (typeof rawArg !== "object" || rawArg === null || Array.isArray(rawArg))
    ) {
      return errJson(
        new StudioError("VALIDATION_ERROR", `工具 ${name} 的 arguments 必須為 JSON 物件`, 400)
      );
    }
    const raw = (rawArg ?? {}) as Record<string, unknown>;

    try {
      assertStrictToolArguments(name, raw);
      switch (name) {
        case "list_projects": {
          const projects = await store.listProjects();
          return okJson({ projects });
        }

        case "create_project": {
          const args = z
            .object({
              name: z.string().min(1),
              projectId: z.string().optional(),
              defaultAspectRatio: z.string().optional(),
              requireApprovalForPaidRuns: z.boolean().optional(),
            })
            .parse(raw);
          const res = await store.createProject({
            name: args.name,
            projectId: args.projectId,
            settings: {
              ...(args.defaultAspectRatio ? { defaultAspectRatio: args.defaultAspectRatio } : {}),
              ...(args.requireApprovalForPaidRuns !== undefined
                ? { requireApprovalForPaidRuns: args.requireApprovalForPaidRuns }
                : {}),
            },
          });
          return okJson({
            projectId: res.project.projectId,
            projectRoot: res.manifest.projectRoot,
            directories: res.manifest.directories,
            revision: res.canvas.revision,
          });
        }

        case "get_project_state": {
          const { projectId } = z.object({ projectId: z.string().min(1) }).parse(raw);
          const [project, episodes, canvas, manifest, jobs, analyses, activeStyle, styleLib] =
            await Promise.all([
              store.getProjectMeta(projectId),
              store.listEpisodes(projectId),
              store.getCanvas(projectId),
              store.getManifest(projectId),
              store.listJobs(projectId),
              store.listAnalyses(projectId),
              store.resolveProjectStyleContext(projectId),
              store.loadStyleLibrary().catch(() => null),
            ]);
          const pendingCameraChanges: PendingCameraChangeSummary[] = [];
          const episodeCanvases = await Promise.all(
            episodes.map((ep) =>
              ep.episodeId === canvas.episodeId
                ? Promise.resolve(canvas)
                : store.getCanvas(projectId, ep.episodeId).catch(() => null)
            )
          );
          episodes.forEach((ep, idx) => {
            const epCanvas = episodeCanvases[idx];
            if (!epCanvas) return;
            pendingCameraChanges.push(
              ...collectPendingCameraChanges(epCanvas, styleLib, {
                episodeId: ep.episodeId,
                episodeName: ep.name,
              })
            );
          });
          const pendingApprovals = await enrichJobsWithContinuity(
            { store, ideaStore },
            projectId,
            jobs.filter((j) => j.status === "AWAITING_APPROVAL"),
            { episodeId: canvas.episodeId, canvas }
          );
          return okJson({
            project,
            episodes,
            revision: canvas.revision,
            pendingCameraChangeCount: pendingCameraChanges.length,
            pendingCameraChanges,
            pendingApprovals,
            activeJobs: jobs.filter((j) => ["QUEUED", "RUNNING", "DOWNLOADING"].includes(j.status)),
            analysisCount: analyses.length,
            activeStyle,
            manifest,
          });
        }

        case "get_canvas": {
          const { projectId, episodeId, summaryOnly } = z
            .object({
              projectId: z.string().min(1),
              episodeId: z.string().min(1).optional(),
              summaryOnly: z.boolean().optional(),
            })
            .parse(raw);
          const ep = store.normalizeEpisodeId(episodeId);
          const [canvas, styleLib, episodes] = await Promise.all([
            store.getCanvas(projectId, ep),
            store.loadStyleLibrary().catch(() => null),
            store.listEpisodes(projectId).catch(() => []),
          ]);
          const epMeta = episodes.find((e) => e.episodeId === ep);
          const pendingCameraChanges = collectPendingCameraChanges(canvas, styleLib, {
            episodeId: ep,
            episodeName: epMeta?.name,
          });
          if (summaryOnly) {
            return okJson({
              ...canvas,
              pendingCameraChangeCount: pendingCameraChanges.length,
              pendingCameraChanges,
              nodes: canvas.nodes.map((n) =>
                n.type === "prompt"
                  ? {
                      ...n,
                      data: {
                        ...n.data,
                        content:
                          n.data.content.length > 200
                            ? `${n.data.content.slice(0, 200)}...`
                            : n.data.content,
                        history: [],
                      },
                    }
                  : n
              ),
            });
          }
          return okJson({
            ...canvas,
            pendingCameraChangeCount: pendingCameraChanges.length,
            pendingCameraChanges,
          });
        }

        case "upsert_nodes": {
          const args = z
            .object({
              projectId: z.string().min(1),
              episodeId: z.string().min(1).optional(),
              expectedRevision: z.number().int().min(1),
              nodes: z.array(CanvasNodeSchema).default([]),
              deleteNodeIds: z.array(z.string()).optional(),
              autoAttachCameraCards: z.boolean().optional(),
              changeReason: z.string().max(240).optional(),
              markCameraChangeSyncedIds: z.array(z.string()).optional(),
              updatedBy: z.string().optional(),
            })
            .parse(raw);

          const ep = store.normalizeEpisodeId(args.episodeId);
          const hasExplicitCameraNodes = args.nodes.some((n) => n.type === "camera_motion");
          const promptNodes = args.nodes.filter(
            (n): n is Extract<(typeof args.nodes)[number], { type: "prompt" }> =>
              n.type === "prompt" && n.data.content.trim().length > 0
          );
          const syncCamIds = (args.markCameraChangeSyncedIds ?? []).filter(Boolean);
          const needsExistingCanvas =
            (args.autoAttachCameraCards !== false &&
              !hasExplicitCameraNodes &&
              promptNodes.length > 0) ||
            syncCamIds.length > 0;

          const autoCamNodes: z.infer<typeof CanvasNodeSchema>[] = [];
          const autoCamEdges: z.infer<typeof CanvasEdgeSchema>[] = [];
          const syncedCamUpdates: z.infer<typeof CanvasNodeSchema>[] = [];

          const MAX_AUTO_CAMERA_CARDS_PER_BATCH = 64;
          const deletedNodeSet = new Set(args.deleteNodeIds ?? []);

          if (needsExistingCanvas) {
            const [existingCanvas, styleLib] = await Promise.all([
              store.getCanvas(args.projectId, ep),
              store.loadStyleLibrary().catch(() => null),
            ]);
            if (existingCanvas.revision !== args.expectedRevision) {
              throw new StudioError(
                "REVISION_CONFLICT",
                `畫布版本已變更（集數 ${ep} 目前為 #${existingCanvas.revision}，請求為 #${args.expectedRevision}），請先重新呼叫 get_canvas。`,
                409,
                {
                  episodeId: ep,
                  currentRevision: existingCanvas.revision,
                  expectedRevision: args.expectedRevision,
                }
              );
            }
            const effectiveCanvas =
              deletedNodeSet.size > 0
                ? {
                    ...existingCanvas,
                    nodes: existingCanvas.nodes.filter((n) => !deletedNodeSet.has(n.id)),
                    edges: existingCanvas.edges.filter(
                      (e) => !deletedNodeSet.has(e.source) && !deletedNodeSet.has(e.target)
                    ),
                  }
                : existingCanvas;

            if (
              args.autoAttachCameraCards !== false &&
              !hasExplicitCameraNodes &&
              promptNodes.length > 0
            ) {
              for (const pNode of promptNodes) {
                if (deletedNodeSet.has(pNode.id)) continue;
                if (autoCamNodes.length >= MAX_AUTO_CAMERA_CARDS_PER_BATCH) break;
                const linked = findLinkedCameraCardsForPrompt(effectiveCanvas, pNode.id);
                if (linked.cameraEdgeIds.length > 0) continue;
                const generated = buildCameraNodesForPrompt(pNode, styleLib, {
                  onlyIfMultiShot: args.autoAttachCameraCards !== true,
                });
                const remainBudget = MAX_AUTO_CAMERA_CARDS_PER_BATCH - autoCamNodes.length;
                if (generated.nodes.length > remainBudget) break;
                autoCamNodes.push(...generated.nodes);
                autoCamEdges.push(...generated.edges);
              }
            }

            if (syncCamIds.length > 0) {
              const nowIso = new Date().toISOString();
              const incomingById = new Map(args.nodes.map((n) => [n.id, n]));
              const camPresetMap = new Map(
                (styleLib?.cameraStyles ?? []).map((c) => [c.id, c])
              );
              for (const camId of syncCamIds) {
                if (deletedNodeSet.has(camId)) continue;
                const candidate =
                  incomingById.get(camId) ??
                  existingCanvas.nodes.find((n) => n.id === camId);
                if (!candidate || candidate.type !== "camera_motion") continue;
                const targetStyleId =
                  candidate.data.cameraStyleId ||
                  candidate.data.changeRequest?.toCameraStyleId;
                const preset = camPresetMap.get(targetStyleId);
                const shotTag = candidate.data.shotNumber || "SH01";
                syncedCamUpdates.push({
                  ...candidate,
                  data: {
                    ...candidate.data,
                    label: preset ? `${shotTag} · ${preset.name}` : candidate.data.label,
                    cameraStyleId: targetStyleId,
                    appliedCameraStyleId: targetStyleId,
                    feelingEffect: preset?.feelingEffect ?? candidate.data.feelingEffect,
                    focalLengthHint:
                      preset?.focalLengthHint ?? candidate.data.focalLengthHint,
                    cameraMoveSummary:
                      preset?.physicalMovePrompt ?? candidate.data.cameraMoveSummary,
                    pendingPromptSync: false,
                    changeRequest: undefined,
                    lastSyncedAt: nowIso,
                  },
                });
              }
            }
          }

          const mergedNodes = [...args.nodes, ...autoCamNodes];
          if (syncedCamUpdates.length > 0) {
            const byId = new Map(mergedNodes.map((n) => [n.id, n]));
            for (const sNode of syncedCamUpdates) {
              byId.set(sNode.id, sNode);
            }
            mergedNodes.length = 0;
            mergedNodes.push(...byId.values());
          }

          const res = await store.patchCanvas(
            args.projectId,
            {
              expectedRevision: args.expectedRevision,
              episodeId: ep,
              updatedBy: args.updatedBy || "mcp-agent",
              changeReason: args.changeReason,
              upsertNodes: mergedNodes,
              deleteNodeIds: args.deleteNodeIds,
              upsertEdges: autoCamEdges.length > 0 ? autoCamEdges : undefined,
            },
            ep
          );
          return okJson({
            episodeId: ep,
            revision: res.canvas.revision,
            updatedNodeIds: res.updatedNodeIds,
            deletedNodeIds: res.deletedNodeIds,
            ...(autoCamNodes.length > 0
              ? { attachedCameraNodeIds: autoCamNodes.map((n) => n.id) }
              : {}),
            ...(syncedCamUpdates.length > 0
              ? { syncedCameraNodeIds: syncedCamUpdates.map((n) => n.id) }
              : {}),
          });
        }

        case "connect_edges": {
          const args = z
            .object({
              projectId: z.string().min(1),
              episodeId: z.string().min(1).optional(),
              expectedRevision: z.number().int().min(1),
              edges: z.array(CanvasEdgeSchema).default([]),
              deleteEdgeIds: z.array(z.string()).optional(),
              updatedBy: z.string().optional(),
            })
            .parse(raw);
          const ep = store.normalizeEpisodeId(args.episodeId);
          const res = await store.patchCanvas(
            args.projectId,
            {
              expectedRevision: args.expectedRevision,
              episodeId: ep,
              updatedBy: args.updatedBy || "mcp-agent",
              upsertEdges: args.edges,
              deleteEdgeIds: args.deleteEdgeIds,
            },
            ep
          );
          return okJson({
            episodeId: ep,
            revision: res.canvas.revision,
            edgeCount: res.canvas.edges.length,
          });
        }

        case "import_asset": {
          const args = z
            .object({
              projectId: z.string().min(1),
              expectedRevision: z.number().int().min(1).optional(),
              sourcePath: z.string().min(1),
              label: z.string().optional(),
              assetRole: AssetRoleSchema.optional(),
              assetCode: z.string().optional(),
              renoiseMaterialId: z.string().optional(),
              addToCanvas: z.boolean().default(true),
              updatedBy: z.string().optional(),
            })
            .parse(raw);
          const res = await store.registerAsset({
            projectId: args.projectId,
            sourcePath: args.sourcePath,
            originalFileName: path.basename(args.sourcePath),
            label: args.label,
            assetRole: args.assetRole,
            assetCode: args.assetCode,
            renoiseMaterialId: args.renoiseMaterialId,
            addToCanvas: args.addToCanvas,
            expectedRevision: args.expectedRevision,
            updatedBy: args.updatedBy || "mcp-agent",
          });
          return okJson({
            assetId: res.asset.assetId,
            storedPath: res.asset.absolutePath,
            httpUrl: res.asset.httpUrl,
            nodeId: res.nodeId,
            revision: res.revision,
          });
        }

        case "analyze_reference_video": {
          const args = z
            .object({
              projectId: z.string().min(1),
              sourceUrl: HttpExternalUrlSchema.optional(),
              localVideoPath: z.string().min(1).optional(),
              sceneThreshold: z.number().min(0.05).max(0.95).optional(),
              minShotDurationSec: z.number().min(0.3).max(15).optional(),
              maxShots: z.number().int().min(1).max(120).optional(),
            })
            .parse(raw);
          const analysis = await replication.analyzeVideo(args.projectId, {
            sourceUrl: args.sourceUrl,
            localVideoPath: args.localVideoPath,
            sceneThreshold: args.sceneThreshold ?? 0.28,
            minShotDurationSec: args.minShotDurationSec ?? 0.8,
            maxShots: args.maxShots ?? 40,
            fallbackIntervalSec: 3,
          });
          return okJson(analysis);
        }

        case "build_canvas_from_analysis": {
          const args = z
            .object({
              projectId: z.string().min(1),
              expectedRevision: z.number().int().min(1),
              analysisId: z.string().min(1),
              shotIndices: z.array(z.number().int().min(1)).optional(),
              includeImageNodes: z.boolean().default(true),
              includeVideoNodes: z.boolean().default(true),
              defaultVideoPresetId: z.string().optional(),
              defaultImagePresetId: z.string().optional(),
              updatedBy: z.string().optional(),
            })
            .parse(raw);
          const res = await replication.buildCanvasFromAnalysis(
            args.projectId,
            args.analysisId,
            {
              expectedRevision: args.expectedRevision,
              shotIndices: args.shotIndices,
              includeImageNodes: args.includeImageNodes,
              includeVideoNodes: args.includeVideoNodes,
              defaultVideoPresetId:
                args.defaultVideoPresetId || "venice.happywan_r2v",
              defaultImagePresetId: args.defaultImagePresetId || "venice.seedream_v5_5",
              updatedBy: args.updatedBy || "mcp-agent",
            }
          );
          return okJson(res);
        }

        case "quote_generation": {
          const { projectId, episodeId, nodeId } = z
            .object({
              projectId: z.string().min(1),
              episodeId: z.string().min(1).optional(),
              nodeId: z.string().min(1),
            })
            .parse(raw);
          const ep = episodeId ? store.normalizeEpisodeId(episodeId) : undefined;
          const quote = await jobRunner.quoteNode(projectId, nodeId, ep);
          return okJson(quote);
        }

        case "run_node": {
          const args = z
            .object({
              projectId: z.string().min(1),
              episodeId: z.string().min(1).optional(),
              nodeId: z.string().min(1),
              dryRun: z.boolean().optional(),
              note: z.string().optional(),
              requestedBy: z.string().optional(),
            })
            .parse(raw);
          const ep = args.episodeId ? store.normalizeEpisodeId(args.episodeId) : undefined;
          const res = await jobRunner.submitNodeRun(args.projectId, args.nodeId, {
            requestedBy: args.requestedBy || "mcp-agent",
            episodeId: ep,
            dryRun: args.dryRun,
            autoApproveFromUi: false,
            note: args.note,
          });
          return okJson({
            approvalRequired: res.approvalRequired,
            code: res.approvalRequired ? "APPROVAL_REQUIRED" : "OK",
            jobId: res.job?.jobId,
            status: res.job?.status ?? "QUOTED",
            estimatedUsd: res.quote.estimatedUsd,
            providerMode: res.quote.providerMode,
            warnings: res.quote.warnings,
            approvalUrl: res.job
              ? `${store.config.publicBaseUrl}/?project=${encodeURIComponent(
                  args.projectId
                )}&approveJob=${encodeURIComponent(res.job.jobId)}`
              : undefined,
          });
        }

        case "get_job_status": {
          const { projectId, jobId } = z
            .object({ projectId: z.string().min(1), jobId: z.string().min(1) })
            .parse(raw);
          const job = await store.getJob(projectId, jobId);
          if (job.status === "AWAITING_APPROVAL") {
            const continuityContext = await resolveJobContinuityContext(
              { store, ideaStore },
              projectId,
              job
            );
            return okJson({ ...job, continuityContext });
          }
          return okJson(job);
        }

        case "get_media_path": {
          const args = z
            .object({
              projectId: z.string().min(1),
              nodeId: z.string().optional(),
              takeId: z.string().optional(),
              analysisId: z.string().optional(),
              includeBase64Thumb: z.boolean().optional(),
            })
            .parse(raw);

          if (args.analysisId) {
            const anl = await store.getAnalysis(args.projectId, args.analysisId);
            return okJson({
              analysisId: anl.analysisId,
              sourceVideoPath: anl.sourceVideoPath,
              sourceVideoUrl: anl.sourceVideoUrl,
              audioTrackPath: anl.audioTrackPath,
              audioTrackUrl: anl.audioTrackUrl,
              contactSheets: anl.contactSheets,
              shotCount: anl.shots.length,
            });
          }

          if (!args.nodeId) {
            throw new StudioError("VALIDATION_ERROR", "請指定 nodeId 或 analysisId", 400);
          }

          const canvas = await store.getCanvas(args.projectId);
          const node = canvas.nodes.find((n) => n.id === args.nodeId);
          if (!node) {
            throw new StudioError("NOT_FOUND", `找不到節點：${args.nodeId}`, 404);
          }

          let absolutePath = "";
          let httpUrl = "";
          let mediaType = "image";
          let thumbPath: string | undefined;

          if (node.type === "asset") {
            absolutePath = node.data.filePath;
            httpUrl = node.data.httpUrl || "";
            mediaType = node.data.mediaType;
            if (mediaType === "image") thumbPath = absolutePath;
          } else if (node.type === "result") {
            const targetTake = args.takeId
              ? node.data.takes.find((t) => t.takeId === args.takeId)
              : node.data.takes.find((t) => t.takeId === node.data.selectedTakeId) ??
                node.data.takes[node.data.takes.length - 1];
            if (!targetTake) {
              throw new StudioError("NOT_FOUND", `節點 ${args.nodeId} 尚無任何成品版本`, 404);
            }
            absolutePath = targetTake.filePath;
            httpUrl = targetTake.httpUrl;
            mediaType = targetTake.mediaType;
            thumbPath = targetTake.thumbPath || (mediaType === "image" ? absolutePath : undefined);
          } else {
            throw new StudioError(
              "VALIDATION_ERROR",
              `節點 ${args.nodeId} 類型為 ${node.type}，請指定 asset 或 result 節點`,
              400
            );
          }

          const stat = await fsp.stat(absolutePath).catch(() => null);
          let thumbBase64: string | undefined;
          if (args.includeBase64Thumb && thumbPath) {
            const tBuf = await fsp.readFile(thumbPath).catch(() => null);
            if (tBuf && tBuf.byteLength <= 2 * 1024 * 1024) {
              thumbBase64 = tBuf.toString("base64");
            }
          }

          return okJson({
            nodeId: args.nodeId,
            absolutePath,
            httpUrl,
            mediaType,
            sizeBytes: stat?.size ?? 0,
            ...(thumbBase64 ? { thumbBase64 } : {}),
          });
        }

        // === Phase 4B 追加：6 支想法演變 MCP 工具處理 ===
        case "list_ideas": {
          const { projectId } = z.object({ projectId: z.string().min(1) }).parse(raw);
          const ideas = await requireIdeaStore().listIdeas(projectId);
          return okJson({ ideas });
        }

        case "get_idea_bundle": {
          const args = z
            .object({
              projectId: z.string().min(1),
              ideaId: z.string().min(1),
            })
            .parse(raw);
          const [bundle, activeStyle] = await Promise.all([
            requireIdeaStore().getFullIdeaBundle(args.projectId, args.ideaId),
            store.resolveProjectStyleContext(args.projectId),
          ]);
          return okJson({
            ...bundle,
            activeStyle,
          });
        }

        case "create_idea": {
          const args = z
            .object({
              projectId: z.string().min(1),
              title: z.string().min(1),
              episodeId: z.string().optional(),
            })
            .parse(raw);
          const meta = await requireIdeaStore().createIdea(args.projectId, {
            title: args.title,
            episodeId: args.episodeId,
          });
          return okJson({ meta });
        }

        case "patch_idea_stage": {
          const baseArgs = z
            .object({
              projectId: z.string().min(1),
              ideaId: z.string().min(1),
              stage: IdeaStageSchema,
            })
            .parse(raw);
          const patchBody = PatchIdeaStageBodySchema.parse({
            ...raw,
            author: typeof raw.author === "string" && raw.author.trim() ? raw.author : "mcp-agent",
          });
          const res = await patchIdeaStageCore(
            { store, ideaStore: requireIdeaStore() },
            baseArgs.projectId,
            baseArgs.ideaId,
            baseArgs.stage,
            patchBody
          );
          return okJson(res);
        }

        case "run_idea_stage": {
          const args = z
            .object({
              projectId: z.string().min(1),
              ideaId: z.string().min(1),
              stage: IdeaStageSchema,
              engine: AgentEngineIdSchema,
              kind: z.enum(["generate", "revise_storyboard", "compile_prompts"]).optional(),
              model: z.string().optional(),
              profile: z.string().optional(),
              inputSource: z.enum(["upstream", "paste", "file"]).optional(),
              inputFilePath: z.string().min(1).optional(),
              inputText: z.string().optional(),
              globalComment: z.string().optional(),
              shotComments: z.record(z.string(), z.string()).optional(),
              clipIds: z.array(z.string()).optional(),
            })
            .parse(raw);
          const run = await requireAgentRunManager().submitRun(args.projectId, args.ideaId, {
            stage: args.stage,
            kind: args.kind,
            engine: args.engine,
            model: args.model,
            profile: args.profile,
            inputSource: args.inputSource,
            inputFilePath: args.inputFilePath,
            inputText: args.inputText,
            globalComment: args.globalComment,
            shotComments: args.shotComments,
            clipIds: args.clipIds,
          });
          return okJson({ run });
        }

        case "export_idea_prompts_to_canvas": {
          const args = z
            .object({
              projectId: z.string().min(1),
              ideaId: z.string().min(1),
              expectedRevision: z.number().int().min(1),
              episodeId: z.string().optional(),
              clipIds: z.array(z.string().min(1)).min(1),
              updatedBy: z.string().optional(),
            })
            .parse(raw);
          const res = await exportIdeaPromptsToCanvas(
            { store, ideaStore: requireIdeaStore() },
            {
              projectId: args.projectId,
              ideaId: args.ideaId,
              expectedRevision: args.expectedRevision,
              episodeId: args.episodeId,
              clipIds: args.clipIds,
              updatedBy: args.updatedBy || "mcp-agent",
            }
          );
          return okJson(res);
        }

        // === 電影風格 × 鏡頭語言視覺預覽庫：2 支 MCP 工具處理 ===
        case "list_style_presets": {
          const args = z
            .object({
              projectId: z.string().min(1).optional(),
            })
            .parse(raw);
          const [library, activeStyle] = await Promise.all([
            store.loadStyleLibrary(),
            args.projectId
              ? store.resolveProjectStyleContext(args.projectId)
              : Promise.resolve(undefined),
          ]);
          return okJson({
            schemaVersion: library.schemaVersion,
            updatedAt: library.updatedAt,
            filmLooks: library.filmLooks,
            cameraStyles: library.cameraStyles,
            ...(activeStyle ? { activeStyle } : {}),
          });
        }

        case "set_project_style": {
          const args = z
            .object({
              projectId: z.string().min(1),
              filmLookId: z.string().nullable().optional(),
              cameraStyleIds: z.array(z.string()).max(5).optional(),
              customDirectorNote: z.string().max(800).optional(),
            })
            .parse(raw);
          const activeStyle = await store.updateProjectStyleProfile(args.projectId, {
            ...(args.filmLookId !== undefined ? { filmLookId: args.filmLookId } : {}),
            ...(args.cameraStyleIds !== undefined
              ? { cameraStyleIds: args.cameraStyleIds }
              : {}),
            ...(args.customDirectorNote !== undefined
              ? { customDirectorNote: args.customDirectorNote }
              : {}),
          });
          return okJson({ activeStyle });
        }

        // === Phase 5 進階製片三件套：5 支 MCP 工具處理 ===
        case "generate_shot_keyframes": {
          const baseArgs = z
            .object({
              projectId: z.string().min(1),
              ideaId: z.string().min(1),
              dryRun: z.boolean().default(false),
            })
            .parse(raw);
          const svc = requireProductionService();
          if (baseArgs.dryRun) {
            const quoteReq = KeyframeQuoteRequestSchema.parse(raw);
            const quote = await svc.quoteShotKeyframes(
              baseArgs.projectId,
              baseArgs.ideaId,
              quoteReq
            );
            return okJson({ dryRun: true, ...quote });
          }
          const genReq = KeyframeGenerateRequestSchema.parse(raw);
          const result = await svc.generateShotKeyframes(
            baseArgs.projectId,
            baseArgs.ideaId,
            genReq
          );
          return okJson({ dryRun: false, ...result });
        }

        case "assemble_episode_video": {
          const { projectId } = z.object({ projectId: z.string().min(1) }).parse(raw);
          const req = AssembleEpisodeRequestSchema.parse(raw);
          const assembly = await requireProductionService().assembleEpisodeVideo(projectId, req);
          return okJson({ assembly });
        }

        case "list_episode_assemblies": {
          const { projectId } = z.object({ projectId: z.string().min(1) }).parse(raw);
          const assemblies = await requireProductionService().listAssemblies(projectId);
          return okJson({ assemblies, total: assemblies.length });
        }

        case "list_renoise_subjects": {
          const args = z
            .object({
              kind: RenoiseSubjectKindSchema.optional(),
              query: z.string().optional(),
              limit: z.number().int().min(1).max(20).optional(),
            })
            .parse(raw);
          const res = await requireProductionService().listRenoiseSubjects(args);
          return okJson(res);
        }

        case "composite_character_prop": {
          const baseArgs = z
            .object({
              projectId: z.string().min(1),
              dryRun: z.boolean().default(false),
            })
            .parse(raw);
          const svc = requireProductionService();
          if (baseArgs.dryRun) {
            const quoteReq = CompositeQuoteRequestSchema.parse(raw);
            const quote = await svc.quoteComposite(baseArgs.projectId, quoteReq);
            return okJson({ dryRun: true, ...quote });
          }
          const runReq = CompositeRunRequestSchema.parse(raw);
          const result = await svc.runComposite(baseArgs.projectId, runReq);
          return okJson({ dryRun: false, ...result });
        }

        default:
          throw new StudioError("NOT_FOUND", `未知的 MCP 工具：${name}`, 404);
      }
    } catch (err) {
      return errJson(err, [store.config.dataDir]);
    }
  });

  return server;
}
