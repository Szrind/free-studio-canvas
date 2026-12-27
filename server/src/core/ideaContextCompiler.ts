import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  formatCompactCameraStyleIndex,
  type IdeaDocumentMeta,
  type IdeaPlatform,
  type IdeaStage,
  type IdeaStageParams,
  type IdeaVideoEngine,
  type LoadedSkillMeta,
  type Manifest,
  type ResolvedProjectStyleContext,
  type StoryboardClip,
  type StoryboardPayload,
  type StoryboardShot,
} from "@studio/shared";
import type { ProjectStore } from "./store.js";
import type { IdeaStore } from "./ideaStore.js";

export interface CompiledContextPack {
  promptText: string;
  loadedSkills: LoadedSkillMeta[];
  contextWarnings: string[];
}

/**
 * 內建 Stage 2 劇本微表演與對白實戰常數（零外部依賴，免設外掛規則檔即可開箱使用）
 */
const BUILTIN_STAGE2_MICRO_ACTING_RULES = `
### Stage 2 內建影視微表演與對白鐵律（Zero-ENOENT 精要）
1. **保護層失效曲線**：角色情緒絕不開局直接崩潰，先用克制小動作撐住體面（壓指節、吞嚥、停頓半秒），受壓迫後才從下頷/眼神/呼吸露出裂縫。
2. **FACS/AU 微表演註記**：劇本層可標註精簡生理微動作（如「眉心微聚、下頷肌緊繃、喉結輕滾」），進 Stage 3/4 嚴格轉為攝影機肉眼可見的純白話生理動作。
3. **非工整打斷口語對白**：禁止朗誦腔、說教長段與 AI 排比句；允許半句打斷、停頓、改口與潛台詞。
4. **語速硬預算**：每句對白嚴格控制 **≤ 3–4 字/秒**；超速必須刪字或留出靜默空拍。
5. **三層聲景基線**：環境底噪 + 動作寫實音效 + 對白；暗夜場景尾聲預鎖「平緩冷風輕拂枯草細碎沙沙聲」，嚴禁「呼嘯」與空泛死寂。
6. **長片少斷點切段**：依切段策略標出建議 Clip 分段（常規多鏡 25–32s 主力；高強度大招/微表情特寫 10–15s 獨立分段）。
`.trim();

const BUILTIN_STAGE3_JSON_PROTOCOL = `
### Stage 3 輸出格式硬契約（精簡扁平 JSON，由後端確定性水合）
1. 僅允許使用專案資產表中的**中性資產代碼**（如 \`C01\`、\`S05\`、\`P01\`、\`A02\`）；**嚴禁出現** \`图1\`、\`@圖片1\`、\`@material:\`、\`{}\`、\`00:00\`、\`21:9\`、\`480p\`、\`24fps\` 與具體人類年齡詞！
2. 鏡號與 Clip 編號一律由系統規範為 \`CL01, CL02...\` 與 \`SH01, SH02...\`（絕不使用 \`S01\` 以免與場景碼撞車）。
3. 必須將合法 JSON 完整包裹在以下標記內（標記外請勿輸出額外廢話）：
<<<STUDIO_JSON_START>>>
{
  "styleBible": {
    "aspectRatio": "21:9",
    "filmStock": "Kodak Vision3 500T",
    "lightingDirection": "開場光源方向與暗場控制",
    "colorPalette": {
      "primary65": "主色 65%",
      "secondary25": "輔色 25%",
      "baseAccent10": "第 0 秒已存在點綴光色 10%",
      "burstAccents": [{ "shotId": "SH05", "colorDesc": "僅後段爆發色（不入全局）" }]
    },
    "spatialAnchors": { "left": "左錨點", "center": "中錨點", "right": "右錨點", "axisRule": "軸線規則" },
    "blockingSummary": "站位簡述（多人場必填）",
    "stateMonotonicAxis": "狀態單調遞進軸（只增不減）",
    "audioBaseline": "無配樂；暗夜尾鏡守平緩冷風輕拂細碎沙沙聲"
  },
  "clips": [
    {
      "clipId": "CL01",
      "title": "段落標題",
      "recommendedEngine": "happywan",
      "recommendedPlatform": "renoise",
      "generationMode": "R2V",
      "routeRationale": "選此引擎理由（主力 HappyWan / 微表情 Seedance 2.5 Flash / 暗黑打鬥 Wan 3.0）",
      "cutStyle": "硬切",
      "genrePacing": "暗黑民俗懸疑，前穩後急",
      "crossClipCut": "本段結束與下段銜接策略",
      "audioBridge": "音軌過渡方式"
    }
  ],
  "shots": [
    {
      "shotId": "sh_01",
      "clipId": "CL01",
      "durationSec": 4,
      "shotSize": "中全景",
      "cameraStyleId": "low_angle_tilt_up",
      "cameraMoveSummary": "低角緩推停門框",
      "openingFrame": "第0秒首幀構圖與角色站位",
      "mainAction": "純物理白話動作＋肉眼可見微表情（禁小說心理描寫）",
      "endState": "可抽幀檢查之明確終止狀態",
      "assetCodes": ["C01", "S01"],
      "soundHint": "腳步踩過碎磚聲＋平緩冷風細碎沙沙聲",
      "dialogue": [{ "speakerCode": "C01", "voiceAssetCode": "A01", "delivery": "壓低冷靜", "line": "台詞", "mouthSync": "口型同步" }],
      "silentSpeakers": [],
      "controlTags": ["[有動機運鏡]"],
      "lightingBurst": "",
      "transitionNote": "硬切"
    }
  ]
}
<<<STUDIO_JSON_END>>>
`.trim();

const BUILTIN_REVISION_PATCH_PROTOCOL = `
### 同窗點評修訂硬契約（Surgical JSON Patch — 禁重吐整份分鏡！）
1. 你只能針對【可寫目標鏡次】輸出修改；任何標記為 \`approved_locked\` 的鏡次**嚴禁修改或刪除**！
2. 若修改目標鏡勢必影響「未鎖定」相鄰鏡（N-1 / N+1），請獨立放入 \`proposedAdjacentPatches\`（不可偷放進 \`targetPatches\`）。
3. 若修改目標鏡會與「已鎖定」鏡次衝突，請**不要改動該鎖定鏡**，改寫入 \`continuityConflictAlerts\` 提醒導演解鎖。
4. 支援三種操作：\`update\`（局部欄位補丁）、\`insert_after\`（拆鏡／增鏡）、\`delete\`（刪鏡，禁刪已鎖定鏡）。
5. 必須附帶 3 行《修訂對帳單》（\`revisionAudit3Lines\`）：① 改動鏡次清單、② 刪除或替換詞清單、③ 本次聚焦變量。
6. 嚴格包裹在以下標記內回傳：
<<<STUDIO_JSON_START>>>
{
  "revisionAudit3Lines": [
    "改動鏡次：SH02（壓縮對白）、SH04（拆鏡補特寫）",
    "刪除/替換詞：刪除「呼嘯」、替換為「平緩冷風輕拂細碎沙沙聲」",
    "聚焦變量：修正語速超標並強化保護層微表情"
  ],
  "targetPatches": [
    { "op": "update", "shotId": "sh_02", "patch": { "mainAction": "...", "soundHint": "..." }, "reason": "依點評修正" }
  ],
  "proposedAdjacentPatches": [],
  "continuityConflictAlerts": []
}
<<<STUDIO_JSON_END>>>
`.trim();

const BUILTIN_STAGE4_CLIP_PROTOCOL = `
### Stage 4 單條 Clip 完整提示詞編譯硬契約（零雙重載入 ＋ 四大硬紀律）
1. **開頭第一行去劇透**：首行**只寫**「總秒數＋總鏡數＋切鏡方式＋題材節奏」（例如「12秒3镜硬切，暗夜民俗悬疑实拍，前稳后急。」），**嚴禁**在首行或開頭全局鎖中劇透中後段劇情、爆發光色、轉場道具或結局！
2. **第 0 秒時態隔離**：開頭全局資產鎖與母色卡**僅寫第 0 秒已存在狀態**；爆發光色、戰損、後段出現道具只能寫在對應鏡次時間段內。
3. **零幻覺標準資產槽位**：凡引用角色／場景／道具／音色資產時，**一律寫標準槽位碼 \`{{ASSET:C01}}\`（例 \`{{ASSET:C01}}\`、\`{{ASSET:S05}}\`、\`{{ASSET:A02}}\`）**，嚴禁自行編造 \`@material:數字\`、\`图1\` 或 \`@圖片1\`！後端將依目標平台唯一一次確定性展開。
4. **台詞引號內禁夾雜任何資產槽位碼**；正文**嚴禁出現** \`21:9\`、\`480p\`、\`720p\`、\`1080p\`、\`24fps\` 及任何具體人類年齡詞！
5. **純中文字數控制與時間軸無空隙**：每鏡時間段連續銜接且末秒精準等於本段總秒數。
6. 嚴格包裹在以下標記內回傳：
<<<STUDIO_JSON_START>>>
{
  "templatePrompt": "完整單條 Clip 正式提示詞（使用 {{ASSET:C01}} 槽位碼）",
  "agentSelfCheckSummary": "一句話摘要三項內部自檢（物理幾何／切點留白 -0.45s／反向召喚否定詞）"
}
<<<STUDIO_JSON_END>>>
`.trim();

function extractSkillVersionLabel(skillId: string, content: string): string {
  const firstLines = content.split(/\r?\n/).slice(0, 20).join(" ");
  const verMatch = firstLines.match(/\b[vV](\d+\.\d+(?:\.\d+)?)\b/);
  const shortId = skillId
    .replace(/-video-director$/, "")
    .replace(/-cinema-director$/, "")
    .replace(/-director$/, "");
  return verMatch ? `${shortId} V${verMatch[1]}` : shortId;
}

function shortSha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 8);
}

/**
 * 統一上下文與選配導演規則編譯器
 * 內建完整四階段電影編導協議，並支援依專案自訂目錄（01_Skills導演系統）或 STUDIO_SKILLS_HUB_DIR 載入外掛 Markdown 規則，確保 Stage 4 按 Clip 單引擎隔離載入
 */
export class IdeaContextCompiler {
  constructor(
    private readonly projectStore: ProjectStore,
    private readonly ideaStore: IdeaStore
  ) {}

  private async readSkillFile(
    projectId: string,
    skillId: string,
    relPath: string
  ): Promise<{ content: string; sourcePath: string } | null> {
    const projectSkillsDir = this.projectStore.getProjectPaths(projectId).skillsDir;
    const candidates = [
      path.join(projectSkillsDir, skillId, relPath),
      ...(this.projectStore.config.skillsHubDir
        ? [path.join(this.projectStore.config.skillsHubDir, skillId, relPath)]
        : []),
    ];

    for (const candidate of candidates) {
      try {
        const content = await fs.readFile(candidate, "utf8");
        if (content.trim()) {
          return { content, sourcePath: candidate };
        }
      } catch {
        // 嘗試下一個來源
      }
    }
    return null;
  }

  private async loadSkillBundle(
    projectId: string,
    skillId: string,
    referenceFiles: string[],
    maxCharsPerFile = 14000
  ): Promise<{
    sectionText: string;
    meta: LoadedSkillMeta | null;
    warnings: string[];
  }> {
    const warnings: string[] = [];
    const main = await this.readSkillFile(projectId, skillId, "SKILL.md");
    if (!main) {
      // 僅在用戶顯式配置外部 STUDIO_SKILLS_HUB_DIR 時提示缺少覆寫檔；預設開箱環境靜默使用內建標準協議
      if (this.projectStore.config.skillsHubDir) {
        warnings.push(`未在自訂規則目錄找到 ${skillId}/SKILL.md，已使用內建編導規範執行。`);
      }
      return { sectionText: "", meta: null, warnings };
    }

    const parts: string[] = [
      `=== 權威導演規則：${skillId} ===`,
      main.content.slice(0, maxCharsPerFile),
    ];
    const refsLoaded: string[] = [];
    let hashInput = main.content;

    for (const refName of referenceFiles) {
      const ref = await this.readSkillFile(projectId, skillId, path.join("references", refName));
      if (ref) {
        refsLoaded.push(refName);
        hashInput += "\n" + ref.content;
        parts.push(`--- 參考專題：${skillId}/references/${refName} ---`);
        parts.push(ref.content.slice(0, maxCharsPerFile));
      } else {
        warnings.push(`可選參考檔 ${skillId}/references/${refName} 不存在，已自動略過。`);
      }
    }

    const meta: LoadedSkillMeta = {
      id: skillId,
      versionLabel: extractSkillVersionLabel(skillId, main.content),
      sha256Short: shortSha256(hashInput),
      referencesLoaded: refsLoaded,
    };
    return { sectionText: parts.join("\n\n"), meta, warnings };
  }

  private buildAssetTableSection(manifest: Manifest): string {
    if (!manifest.assets || manifest.assets.length === 0) {
      return "（本專案尚未註冊資產代碼，請依劇情以 C01/S01/P01/A01 等中性代碼命名並在之後補齊素材。）";
    }
    const rows = manifest.assets.map((a) => {
      const code = a.assetCode || a.label.match(/^([A-Z]\d+)/)?.[1] || a.assetId;
      const status = a.externalRefs?.renoiseMaterialId
        ? "已綁定Renoise素材"
        : a.sizeBytes > 0
        ? "僅本地檔案"
        : "待補素材";
      return `- ${code} | ${a.assetRole} | ${a.label} | ${status}`;
    });
    return rows.join("\n");
  }

  private async loadWorldBibleSummary(
    projectId: string,
    selectedAssetCodes: string[],
    budgetChars = 10000
  ): Promise<{ text: string; warnings: string[] }> {
    const warnings: string[] = [];
    const wbDirs = await this.ideaStore.resolveReadonlyWorldBibleDirs(projectId);
    if (wbDirs.length === 0) return { text: "", warnings };

    const chunks: string[] = [];
    let used = 0;
    const codeFilter = new Set(selectedAssetCodes.map((c) => c.toUpperCase()));

    for (const dir of wbDirs) {
      let files: string[] = [];
      try {
        files = (await fs.readdir(dir))
          .filter((f) => /\.(md|txt)$/i.test(f))
          .sort();
      } catch {
        continue;
      }

      for (const file of files) {
        if (used >= budgetChars) break;
        try {
          const content = await fs.readFile(path.join(dir, file), "utf8");
          let snippet = content.trim();
          // 若指定角色代碼且單檔偏長，優先保留含角色代碼或總綱前段
          if (codeFilter.size > 0 && snippet.length > 2600) {
            const lines = snippet.split(/\r?\n/);
            const kept: string[] = [];
            for (let i = 0; i < lines.length; i++) {
              const line = lines[i];
              const hit =
                i < 25 ||
                line.startsWith("#") ||
                Array.from(codeFilter).some((c) => line.toUpperCase().includes(c));
              if (hit) kept.push(line);
            }
            snippet = kept.join("\n");
          }
          const remain = budgetChars - used;
          const sliced = snippet.slice(0, remain);
          chunks.push(`### [唯讀世界觀活文檔] ${file}\n${sliced}`);
          used += sliced.length;
        } catch {
          warnings.push(`略過無法讀取的唯讀活文檔：${file}`);
        }
      }
    }

    return { text: chunks.join("\n\n"), warnings };
  }

  /**
   * 組裝「導演已鎖定之電影視覺風格與鏡頭語言基準」高優先級注入區塊（供 AI 編導引擎全鏈路自動參照）
   * 若專案未鎖定任何電影風格、鏡頭語言且無自訂導演備註，回傳空字串（完全不干擾未鎖定專案）
   */
  private async buildLockedDirectorStyleBlock(
    projectId: string,
    stage: IdeaStage | "revise_storyboard"
  ): Promise<string> {
    let ctx: ResolvedProjectStyleContext;
    try {
      ctx = await this.projectStore.resolveProjectStyleContext(projectId);
    } catch {
      return "";
    }

    const look = ctx.activeFilmLook;
    const cams = ctx.activeCameraStyles ?? [];
    const customNote = (ctx.profile.customDirectorNote || "").trim();

    if (!look && cams.length === 0 && !customNote) {
      return "";
    }

    const lines: string[] = [
      "## 【導演已鎖定之電影視覺風格與鏡頭語言基準（AI 編導引擎必須嚴格參照）】",
    ];

    if (look) {
      const mediumLabel =
        look.mediumType === "anime_2d"
          ? "2D 動漫／動畫劇集"
          : look.mediumType === "stylized_3d"
          ? "3D 國漫／風格化動畫"
          : "真人實拍電影";

      lines.push(
        `### 鎖定視覺風格：${look.name}${look.enName ? ` (${look.enName})` : ""}【媒介：${mediumLabel}】`,
        `- 底片／渲染規格（filmStock）：${look.filmStock}`,
        ...(look.lightingDirection
          ? [`- 打光方向與暗場基準（lightingDirection）：${look.lightingDirection}`]
          : []),
        `- 第 0 秒母色卡（65% / 25% / 10%）：主色 65%「${look.colorPalette.primary65}」／輔色 25%「${look.colorPalette.secondary25}」／點綴 10%「${look.colorPalette.baseAccent10}」`,
        ...(look.textureRules ? [`- 材質與紋理紀律（textureRules）：${look.textureRules}`] : []),
        ...(look.audioHint ? [`- 聲景氛圍提示（audioHint）：${look.audioHint}`] : []),
        ...(look.directorPromptBlock
          ? [`- 導演風格指令（directorPromptBlock）：${look.directorPromptBlock}`]
          : []),
        ...(look.avoidRules ? [`- 風格避坑禁詞（avoidRules）：${look.avoidRules}`] : [])
      );

      if (look.mediumType === "anime_2d") {
        lines.push(
          "### 【渲染媒介強制切換：2D 動漫／動畫劇集模式（自動覆蓋真人實拍預設）】",
          "- 本專案目前鎖定 **2D 動漫／動畫媒介**！請**強制覆蓋**下游範本中預設的「電影級真人實拍、真實皮膚毛孔紋理（retaining real fine pores）、35mm 真人攝影」等實拍措辭。",
          "- 人物與場景描寫必須嚴格鎖定 2D 動畫美術語言（線稿密度、賽璐璐／水彩／水墨上色、2D 陰影分層、作畫張力粒子與光影合成），嚴禁產生「真人 Cosplay 或真實毛孔照片感」；同時完整保留電影級運鏡、景深調度與情緒微表演！"
        );
      } else if (look.mediumType === "stylized_3d") {
        lines.push(
          "### 【渲染媒介強制切換：3D 國漫／風格化動畫模式（自動覆蓋真人實拍預設）】",
          "- 本專案目前鎖定 **3D 國漫／風格化動畫媒介**！請**強制覆蓋**預設的「真人實拍／手機實景感」，改以對應之風格化 3D 渲染語言描寫（厚塗油畫筆觸貼圖／美漫半調網點抽幀／次世代國漫布料玉石物理／UE5 暗黑電影 CG／手工毛氈定格偶／硬核舊化機甲）。",
          "- 嚴禁退回真人 Cosplay 攝影質感，同時完整保留電影級鏡頭運動、空間軸線與物理重量感！"
        );
      }
    }

    if (cams.length > 0) {
      lines.push(
        "### 鎖定主力鏡頭／運鏡語言（優先落實於分鏡與生片描寫；每鏡必寫清『機位起點 → 物理移動軌跡與速度 → 景別焦段體感 → 結尾定格落點』，嚴禁空泛『電影感運鏡』）："
      );
      for (const cam of cams) {
        lines.push(
          `- **${cam.name}** (${cam.enName || cam.motionType} · 焦段參考 ${cam.focalLengthHint}${cam.shotSizeHint ? ` · 景別 ${cam.shotSizeHint}` : ""})`,
          ...(cam.feelingEffect ? [`  - 心理體感與情緒效果：${cam.feelingEffect}`] : []),
          ...(cam.whenToUse ? [`  - 適用拍點：${cam.whenToUse}`] : []),
          ...(cam.physicalMovePrompt
            ? [`  - 中文物理運鏡白話：${cam.physicalMovePrompt}`]
            : []),
          ...(cam.enMovePrompt
            ? [`  - 英文光學運鏡參考：${cam.enMovePrompt}`]
            : []),
          ...(cam.blockingTip ? [`  - 調度與防呆提示：${cam.blockingTip}`] : [])
        );
      }
    }

    if (customNote) {
      lines.push(`### 導演額外視覺備註（customDirectorNote）\n${customNote}`);
    }

    // 依階段補充精準對齊紀律
    if (stage === "prose" || stage === "script") {
      lines.push(
        "### 本階段對齊要求（正文／劇本）",
        "- 敘事氛圍、環境光影戲劇張力、場景肌理與場次空間調度必須與上述電影視覺風格與鏡頭語言傾向高度一致；劇本動作與視覺節奏請為上述運鏡預留明確物理觸發點。"
      );
    } else if (stage === "storyboard" || stage === "revise_storyboard") {
      lines.push(
        "### 本階段對齊要求（分鏡／點評修訂）",
        "- `styleBible.filmStock`、`styleBible.lightingDirection`、`styleBible.colorPalette.{primary65,secondary25,baseAccent10}` 必須直接對齊上述電影風格（嚴守第 0 秒時態隔離，後段爆發光色僅記於 `burstAccents` 與對應鏡次）。",
        "- 請在 `shots[].cameraMoveSummary` 與 `openingFrame` 優先體現上述鎖定鏡頭語言之調度與站位邏輯；嚴禁在任何欄位寫入 `21:9`、`480p`、`720p`、`1080p`、`24fps` 或具體人類年齡詞！"
      );
    } else {
      lines.push(
        "### 本階段對齊要求（Stage 4 完整提示詞）",
        "- 必須將上述鎖定影調、打光、材質紋理與運鏡語言轉譯為攝影機肉眼可見的純物理白話描述；嚴守開頭第一行去劇透、第 0 秒時態隔離、零禁詞（絕不寫入 `21:9`/`480p`/`720p`/`1080p`/`24fps`/具體人類年齡詞）與零自造 `@material`（一律用 `{{ASSET:代碼}}` 槽位碼）。"
      );
    }

    return lines.join("\n");
  }

  async compileStagePrompt(
    projectId: string,
    ideaMeta: IdeaDocumentMeta,
    stage: Exclude<IdeaStage, "prompts">,
    inputText: string,
    params: IdeaStageParams
  ): Promise<CompiledContextPack> {
    const manifest = await this.projectStore.getManifest(projectId);
    const loadedSkills: LoadedSkillMeta[] = [];
    const contextWarnings: string[] = [];
    const sections: string[] = [];

    // 1. 載入對應階段選配外掛規則（無外掛時自動採用內建標準協議）
    if (stage === "prose") {
      const b = await this.loadSkillBundle(projectId, "story-director", [
        "adaptation-and-directors.md",
      ]);
      if (b.meta) loadedSkills.push(b.meta);
      contextWarnings.push(...b.warnings);
      if (b.sectionText) sections.push(b.sectionText);
    } else if (stage === "script") {
      const b = await this.loadSkillBundle(projectId, "story-director", [
        "adaptation-and-directors.md",
      ]);
      if (b.meta) loadedSkills.push(b.meta);
      contextWarnings.push(...b.warnings);
      if (b.sectionText) sections.push(b.sectionText);
      sections.push(BUILTIN_STAGE2_MICRO_ACTING_RULES);
    } else if (stage === "storyboard") {
      const b = await this.loadSkillBundle(projectId, "story-director", [
        "blocking-and-field-patches.md",
        "handoff-templates.md",
      ]);
      if (b.meta) loadedSkills.push(b.meta);
      contextWarnings.push(...b.warnings);
      if (b.sectionText) sections.push(b.sectionText);

      const qa = await this.loadSkillBundle(
        projectId,
        "storyboard-qa-gate",
        [],
        4500
      );
      if (qa.meta) loadedSkills.push(qa.meta);
      contextWarnings.push(...qa.warnings);
      if (qa.sectionText) sections.push(qa.sectionText);
      sections.push(BUILTIN_STAGE3_JSON_PROTOCOL);
      const styleLib = await this.projectStore.loadStyleLibrary().catch(() => null);
      sections.push(
        [
          "### 強制標準運鏡基準卡清單（32 選 1 — 每顆分鏡必填 `cameraStyleId`！）",
          "為了讓沒有實拍經驗的導演能直接看見每顆分鏡的 60fps 動態運鏡示意圖，**每一顆 `shots[]` 都必須從以下 32 個標準 ID 中擇一填入 `cameraStyleId`**，且 `cameraMoveSummary` 必須忠實對齊該卡的物理運鏡（嚴禁只寫空泛『電影感運鏡』）：",
          formatCompactCameraStyleIndex(styleLib?.cameraStyles),
        ].join("\n")
      );
    }

    // 2. 唯讀世界觀活文檔（按參數開關與登場角過濾，硬上限 10,000 字元）
    if (params.includeWorldBible !== false) {
      const wb = await this.loadWorldBibleSummary(
        projectId,
        params.selectedAssetCodes ?? [],
        10000
      );
      contextWarnings.push(...wb.warnings);
      if (wb.text) sections.push(wb.text);
    }

    // 3. 精簡專案中性資產代碼表（絕不塞數字 material ID 逼 LLM 死背）
    const assetSection = this.buildAssetTableSection(manifest);

    // 3.5 導演已鎖定之電影視覺風格與鏡頭語言基準（供 AI 編導引擎嚴格參照）
    const lockedStyleBlock = await this.buildLockedDirectorStyleBlock(projectId, stage);

    // 4. 任務指令
    let taskInstruction = "";
    if (stage === "prose") {
      taskInstruction = [
        `你現在執行 Studio Canvas「想法演變 · Stage 1 [草稿轉正文]」。`,
        `- 演變單標題：${ideaMeta.title}`,
        `- 集數/場次：${params.episodeLabel || ideaMeta.title}`,
        `- 目標成片時長：${params.targetDurationSec ?? 90} 秒（正文建議甜區 800–2,000 字，視畫面密度調整）`,
        `- 題材基調：${params.genreTone || "暗黑民俗志怪"}`,
        `- 是否首集 EP001：${params.isFirstEpisode ? "是（請守首集四前提）" : "否"}`,
        ...(params.directorFilter ? [`- 編劇敘事名導參考：${params.directorFilter}`] : []),
        `- 請直接輸出繁體中文（台灣電影敘事用語）具高度畫面感與戲劇張力的單集小說正文 Markdown；嚴禁流水帳、AI 說教腔與任何語言具體人類年齡詞；請勿輸出多餘開場白。`,
      ].join("\n");
    } else if (stage === "script") {
      taskInstruction = [
        `你現在執行 Studio Canvas「想法演變 · Stage 2 [正文轉劇本]」。`,
        `- 演變單標題：${ideaMeta.title}`,
        `- 畫幅基準：${params.aspectRatio || "21:9"}`,
        `- 切段策略：${params.chunkStrategy === "short_10_15s" ? "短段精控（10–15s 單段）" : "長片少斷點（25–32s 主力，大招/特寫獨立 10–15s）"}`,
        `- 壓縮載體偏好：${params.compressionCarrier === "vo_flashback" ? "允許 [VO] 閃回壓縮" : "實物證據與動作壓縮優先"}`,
        `- 單集片長預算上限：${params.budgetSec ?? 90} 秒`,
        `- 請直接輸出繁體中文「AI 影視實戰劇本」Markdown：含標準場次頭（對齊專案 Sxx 代碼）、建議 Clip 切段標記、肉眼可見動作與微表演註記、非工整打斷口語對白（≤3–4 字/秒）與三層聲景線；僅用中性資產代碼，嚴禁下游生片語法。`,
      ].join("\n");
    } else {
      taskInstruction = [
        `你現在執行 Studio Canvas「想法演變 · Stage 3 [劇本轉分鏡]」。`,
        `- 演變單標題：${ideaMeta.title}`,
        `- 預設平台路線：${params.defaultPlatform || "renoise"}`,
        `- 主力路由策略：${params.defaultEngine || "happywan_auto"}（預設 HappyWan 主力均衡；細膩微表情/多輪對白特寫改推 seedance_2_5_flash；暗黑民俗/冷兵器防軟審核備案改推 wan_3_0）`,
        `- 膠片基準：${params.filmStock || "Kodak Vision3 500T"}`,
        `- 畫幅：${params.aspectRatio || "21:9"}`,
        `- 請嚴格依照上方 Stage 3 輸出格式硬契約，輸出合法精簡扁平 JSON 並包裹於 <<<STUDIO_JSON_START>>> ... <<<STUDIO_JSON_END>>> 之間。`,
      ].join("\n");
    }

    const promptText = [
      sections.join("\n\n---\n\n"),
      lockedStyleBlock,
      `### 專案中性資產代碼表（僅供引用代碼，勿編造 ID）\n${assetSection}`,
      `### 本次任務規格\n${taskInstruction}`,
      `### 使用者輸入文本\n${inputText}`,
    ]
      .filter(Boolean)
      .join("\n\n===\n\n");

    return { promptText, loadedSkills, contextWarnings };
  }

  async compileRevisionPrompt(
    projectId: string,
    ideaMeta: IdeaDocumentMeta,
    storyboard: StoryboardPayload,
    input: {
      globalComment?: string;
      shotComments: Record<string, string>;
      allowAdjacent: boolean;
    }
  ): Promise<{
    pack: CompiledContextPack;
    targetShotIds: string[];
    lockedShotIds: string[];
  }> {
    const manifest = await this.projectStore.getManifest(projectId);
    const loadedSkills: LoadedSkillMeta[] = [];
    const contextWarnings: string[] = [];
    const sections: string[] = [];

    const b = await this.loadSkillBundle(projectId, "story-director", [
      "blocking-and-field-patches.md",
    ]);
    if (b.meta) loadedSkills.push(b.meta);
    contextWarnings.push(...b.warnings);
    if (b.sectionText) sections.push(b.sectionText);

    const qa = await this.loadSkillBundle(projectId, "storyboard-qa-gate", [], 4500);
    if (qa.meta) loadedSkills.push(qa.meta);
    contextWarnings.push(...qa.warnings);
    if (qa.sectionText) sections.push(qa.sectionText);

    sections.push(BUILTIN_REVISION_PATCH_PROTOCOL);

    const lockedShotIds = storyboard.shots
      .filter((s) => s.approvalStatus === "approved_locked")
      .map((s) => s.shotId);
    const lockedSet = new Set(lockedShotIds);

    const explicitShotIds = Object.entries(input.shotComments)
      .filter(([, text]) => text.trim().length > 0)
      .map(([sid]) => sid)
      .filter((sid) => !lockedSet.has(sid));

    // 若只有全域點評無指定鏡次，則目標為所有未鎖定鏡次
    const targetShotIds =
      explicitShotIds.length > 0
        ? explicitShotIds
        : storyboard.shots
            .filter((s) => !lockedSet.has(s.shotId))
            .map((s) => s.shotId);

    const targetSet = new Set(targetShotIds);
    const targetIndices = storyboard.shots
      .map((s, idx) => (targetSet.has(s.shotId) ? idx : -1))
      .filter((i) => i >= 0);

    const neighborSet = new Set<string>();
    for (const idx of targetIndices) {
      if (idx > 0) neighborSet.add(storyboard.shots[idx - 1].shotId);
      if (idx < storyboard.shots.length - 1) neighborSet.add(storyboard.shots[idx + 1].shotId);
    }

    const compactShot = (s: StoryboardShot) => ({
      shotId: s.shotId,
      shotNumber: s.shotNumber,
      clipId: s.clipId,
      approvalStatus: s.approvalStatus,
      durationSec: s.durationSec,
      shotSize: s.shotSize,
      cameraStyleId: s.cameraStyleId,
      cameraMoveSummary: s.cameraMoveSummary,
      openingFrame: s.openingFrame,
      mainAction: s.mainAction,
      endState: s.endState,
      assetCodes: s.assetCodes,
      soundHint: s.soundHint,
      dialogue: s.dialogue.map((d) => ({
        speakerCode: d.speakerCode,
        voiceAssetCode: d.voiceAssetCode,
        delivery: d.delivery,
        line: d.line,
        mouthSync: d.mouthSync,
      })),
      controlTags: s.controlTags,
      transitionNote: s.transitionNote,
    });

    const editableTargets = storyboard.shots
      .filter((s) => targetSet.has(s.shotId))
      .map((s) => ({
        ...compactShot(s),
        directorComment: input.shotComments[s.shotId] || "",
      }));

    const readOnlyNeighbors = storyboard.shots
      .filter((s) => !targetSet.has(s.shotId) && (neighborSet.has(s.shotId) || lockedSet.has(s.shotId)))
      .map(compactShot);

    const lockedStyleBlock = await this.buildLockedDirectorStyleBlock(
      projectId,
      "revise_storyboard"
    );
    const styleLibForRev = await this.projectStore.loadStyleLibrary().catch(() => null);
    const cameraIndexForRev = [
      "### 標準運鏡基準卡速查表（修改運鏡時請同步更新 `cameraStyleId`）",
      formatCompactCameraStyleIndex(styleLibForRev?.cameraStyles),
    ].join("\n");

    const promptText = [
      sections.join("\n\n---\n\n"),
      lockedStyleBlock,
      cameraIndexForRev,
      `### 專案中性資產代碼表\n${this.buildAssetTableSection(manifest)}`,
      `### 場次視覺聖經與 Clips 摘要\n${JSON.stringify(
        {
          ideaTitle: ideaMeta.title,
          styleBible: storyboard.styleBible,
          clips: storyboard.clips.map((c) => ({
            clipId: c.clipId,
            title: c.title,
            recommendedEngine: c.recommendedEngine,
            recommendedPlatform: c.recommendedPlatform,
            targetDurationSec: c.targetDurationSec,
          })),
        },
        null,
        2
      )}`,
      `### 導演全域點評\n${input.globalComment?.trim() || "（無全域點評，僅依單鏡點評精準修改）"}\n是否允許對「未鎖定相鄰鏡」提出連動建議：${input.allowAdjacent ? "是（請獨立放於 proposedAdjacentPatches）" : "否（請留空 proposedAdjacentPatches）"}`,
      `### 【可寫目標鏡次（editableTargetShots）】\n${JSON.stringify(editableTargets, null, 2)}`,
      `### 【唯讀相鄰鏡與已鎖定鏡次（嚴禁改動 approved_locked）】\n${JSON.stringify(readOnlyNeighbors, null, 2)}`,
    ]
      .filter(Boolean)
      .join("\n\n===\n\n");

    return {
      pack: { promptText, loadedSkills, contextWarnings },
      targetShotIds,
      lockedShotIds,
    };
  }

  /**
   * Stage 4 單條 Clip 專屬編譯上下文（物理零雙重載入：每次只載入該 Clip 唯一目標引擎 Skill！）
   */
  async compileClipPromptContext(
    projectId: string,
    ideaMeta: IdeaDocumentMeta,
    storyboard: StoryboardPayload,
    clip: StoryboardClip,
    clipShots: StoryboardShot[],
    prevClipHandoff: string | null,
    targetPlatform: IdeaPlatform
  ): Promise<CompiledContextPack> {
    const manifest = await this.projectStore.getManifest(projectId);
    const loadedSkills: LoadedSkillMeta[] = [];
    const contextWarnings: string[] = [];
    const sections: string[] = [];

    const combinedText = [
      clip.title,
      clip.genrePacing,
      clip.routeRationale,
      ...clipShots.map((s) => `${s.mainAction} ${s.openingFrame} ${s.controlTags.join(" ")}`),
    ].join(" ");

    const hitActionDark = /打鬥|打斗|交鋒|劍|刀|武器|暗黑|特效|雷|火|巨像|碎裂|血|追逐|爆炸|怪/.test(
      combinedText
    );
    const hit2dTriptych = /2D|二維|二维|水墨|三聯|三联|繪本|動畫|动画|轉畫材|跨次元/.test(
      combinedText
    );

    const skillId = this.resolveEngineSkillId(clip.recommendedEngine);
    const refs = this.resolveEngineReferences(clip.recommendedEngine, hitActionDark, hit2dTriptych);

    const primary = await this.loadSkillBundle(projectId, skillId, refs, 16000);
    if (primary.meta) loadedSkills.push(primary.meta);
    contextWarnings.push(...primary.warnings);
    if (primary.sectionText) sections.push(primary.sectionText);

    const qa = await this.loadSkillBundle(projectId, "storyboard-qa-gate", [], 4000);
    if (qa.meta) loadedSkills.push(qa.meta);
    contextWarnings.push(...qa.warnings);
    if (qa.sectionText) sections.push(qa.sectionText);

    sections.push(BUILTIN_STAGE4_CLIP_PROTOCOL);

    const spoilerFreeOpeningHint = `${clip.targetDurationSec}秒${clipShots.length}镜${clip.cutStyle || "硬切"}，${clip.genrePacing || "电影写实，节奏递进"}。`;

    const styleLibForClip = await this.projectStore.loadStyleLibrary().catch(() => null);
    const camById = new Map((styleLibForClip?.cameraStyles ?? []).map((c) => [c.id, c]));

    const clipBrief = {
      ideaTitle: ideaMeta.title,
      clipId: clip.clipId,
      title: clip.title,
      targetDurationSec: clip.targetDurationSec,
      engine: clip.recommendedEngine,
      targetPlatform,
      generationMode: clip.generationMode,
      spoilerFreeOpeningLineHint: spoilerFreeOpeningHint,
      styleBibleZeroSecOnly: {
        filmStock: storyboard.styleBible.filmStock,
        lightingDirection: storyboard.styleBible.lightingDirection,
        colorPaletteZeroSec: {
          primary65: storyboard.styleBible.colorPalette.primary65,
          secondary25: storyboard.styleBible.colorPalette.secondary25,
          baseAccent10: storyboard.styleBible.colorPalette.baseAccent10,
        },
        spatialAnchors: storyboard.styleBible.spatialAnchors,
        audioBaseline: storyboard.styleBible.audioBaseline,
      },
      shots: clipShots.map((s) => {
        const camPreset = s.cameraStyleId ? camById.get(s.cameraStyleId) : undefined;
        return {
          shotNumber: s.shotNumber,
          startSec: s.startSec,
          endSec: s.endSec,
          durationSec: s.durationSec,
          shotSize: s.shotSize,
          cameraStyleId: s.cameraStyleId,
          cameraStandardRef: camPreset
            ? `${camPreset.name}（${camPreset.focalLengthHint}｜物理基準：${camPreset.physicalMovePrompt}）`
            : undefined,
          cameraMoveSummary: s.cameraMoveSummary,
          openingFrame: s.openingFrame,
          mainAction: s.mainAction,
          endState: s.endState,
          assetCodes: s.assetCodes,
          lightingBurstOnlyInThisShot: s.lightingBurst || undefined,
          dialogue: s.dialogue,
          silentSpeakers: s.silentSpeakers,
          soundHint: s.soundHint,
          controlTags: s.controlTags,
          transitionNote: s.transitionNote,
        };
      }),
    };

    const lockedStyleBlock = await this.buildLockedDirectorStyleBlock(projectId, "prompts");

    const promptText = [
      sections.join("\n\n---\n\n"),
      lockedStyleBlock,
      "### 【運鏡一致性硬規範】每段時間軸的運鏡描寫必須忠實照該鏡指定的 `cameraStyleId` 與 `cameraStandardRef` 物理基準撰寫，嚴禁擅自換成相反運鏡或空泛『電影感運鏡』，讓畫布上的 60fps 運鏡基準卡與成片完全一致。",
      `### 專案資產代碼表（寫提示詞時一律以 {{ASSET:代碼}} 引用，如 {{ASSET:C01}}）\n${this.buildAssetTableSection(manifest)}`,
      ...(prevClipHandoff
        ? [`### 前一段（唯讀 5 行連續性交接，嚴禁寫入本段開頭造成劇透）\n${prevClipHandoff}`]
        : []),
      `### 本次唯一目標 Clip 規格（請嚴格以 <<<STUDIO_JSON_START>>> ... <<<STUDIO_JSON_END>>> 回傳）\n${JSON.stringify(
        clipBrief,
        null,
        2
      )}`,
    ]
      .filter(Boolean)
      .join("\n\n===\n\n");

    return { promptText, loadedSkills, contextWarnings };
  }

  private resolveEngineSkillId(engine: IdeaVideoEngine): string {
    if (engine === "happywan") return "video-engine-happywan";
    if (engine === "wan_3_0") return "video-engine-wan";
    return "video-engine-seedance";
  }

  private resolveEngineReferences(
    engine: IdeaVideoEngine,
    hitActionDark: boolean,
    hit2dTriptych: boolean
  ): string[] {
    if (engine === "happywan") {
      const refs = ["templates-pill-and-edit.md"];
      if (hitActionDark) refs.push("action-vfx-dark.md");
      if (hit2dTriptych) refs.push("2d-cross-medium-triptych.md");
      return refs;
    }
    if (engine === "wan_3_0") {
      const refs = ["templates-and-pill-v2v.md"];
      if (hitActionDark) refs.push("action-vfx-and-camera.md");
      return refs;
    }
    const refs = ["templates-and-salvage.md"];
    if (hitActionDark) refs.push("action-depth-and-failures.md");
    return refs;
  }
}
