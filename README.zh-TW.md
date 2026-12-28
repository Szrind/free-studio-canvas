<div align="center">

# Free Studio Canvas（自由電影畫布）

**專為「80% 手機操控 × 20% 電腦精修」打造的超輕量自託管 AI 電影工作室、無限節點畫布與 26 工具 MCP 伺服器**

[English](./README.md) · [繁體中文](./README.zh-TW.md) · [給 AI Agent 讀的安裝技能 (`SKILL.md`)](./SKILL.md)

[![CI](https://github.com/Szrind/free-studio-canvas/actions/workflows/ci.yml/badge.svg)](https://github.com/Szrind/free-studio-canvas/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache--2.0-B3924D.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.12-18181C.svg)](#兩分鐘零扣費開箱體驗)
[![MCP Tools](https://img.shields.io/badge/MCP%20Tools-26-B3924D.svg)](#26-支-mcp-工具一覽)
[![Memory](https://img.shields.io/badge/Footprint-~60MB%20RAM-18181C.svg)](#為什麼做-free-studio-canvas)

</div>

> [!IMPORTANT]
> **官方版本永久免費開源（Apache-2.0）**：如果你是花錢買到這個檔案，代表你買貴了——這裡才是免費正版源頭。
>
> **創作者主導・Agent-First 聲明**：本專案由獨立創作者與 AI Agent 協作打造並依現狀（As-Is）免費分享，不提供一對一免費除錯或代架設服務。既然我們都擁有自己的 AI Agent（Claude Code、Antigravity、Cursor、Codex、OpenClaw／Hermes 等），**請直接把本專案 GitHub 網址貼給你的 AI Agent，叫它照 `SKILL.md` 幫你安裝、除錯或擴充新的生圖／生片 API**。

---

## 實機介面預覽｜80% 手機操控 × 20% 桌機暗金工作台

<p align="center">
  <img src="./docs/screenshots/desktop-canvas-dark.jpg" alt="Free Studio Canvas — 黑白灰 × 拉絲暗金無限節點畫布與三層視差" width="100%" />
  <br />
  <sub><em>20% 桌機視角 — 黑白灰 × 沉穩拉絲暗金無限節點畫布、三層 GPU 景深視差、一鍵切換「深黑 ↔ 淺白暗金」與極克制 LIVE 紅點。</em></sub>
</p>

### 80% 手機優先導演台（支援摺疊機與全螢幕 PWA）

| 34 風格 × 32 運鏡滑動實錄（動圖） | 四段想法演變編導 | 一鍵貼連結拉片拆解 | 雙模式配色與人工核准設定 |
| :---: | :---: | :---: | :---: |
| <img src="./docs/screenshots/mobile-camera-motions.webp" width="210" alt="手機風格庫與動態運鏡預覽動圖" /> | <img src="./docs/screenshots/mobile-idea-evolution.jpg" width="210" alt="手機想法演變" /> | <img src="./docs/screenshots/mobile-replication.jpg" width="210" alt="手機拉片復刻" /> | <img src="./docs/screenshots/mobile-settings-dual-theme.jpg" width="210" alt="手機雙模式與安全設定" /> |

### 20% 桌機進階視角

<p align="center">
  <img src="./docs/screenshots/desktop-camera-deck-zh.jpg" alt="Free Studio Canvas v0.1.8 — 運鏡折疊卡表與完整雙語介面" width="100%" />
  <br />
  <sub><em>v0.1.8 新功能 — <strong>運鏡折疊卡表（<code>06·CAM</code>）</strong>與全站完整英文化：自動拆解的多鏡運鏡卡預設收合於左上角卡表不佔畫布，按提示詞分組並支援就地 60fps 運鏡預覽與一鍵編輯，需要排布時亦可隨時展開到畫布。</em></sub>
</p>

| 34 套電影＆動漫視覺風格庫（21:9 實景卡） | 32 種 60fps 電影鏡頭運鏡圖解庫 |
| :---: | :---: |
| <img src="./docs/screenshots/desktop-film-looks.jpg" alt="桌機 34 套電影與動漫視覺風格庫" /> | <img src="./docs/screenshots/desktop-camera-motions.jpg" alt="桌機 32 運鏡圖解庫" /> |

| 製片工坊（角色道具多圖合圖 ＆ 免費串片） | 純 CPU FFmpeg 復刻工作室＆資產匯入 |
| :---: | :---: |
| <img src="./docs/screenshots/desktop-production-studio.jpg" alt="桌機製片工坊角色道具合圖與單集串片" /> | <img src="./docs/screenshots/desktop-replication.png" width="320" alt="桌機復刻工作室" /> |

---

## 為什麼做 Free Studio Canvas？

給同樣**手上有 API、有自己的 AI Agent、有一台常開 VPS 或家中電腦、平常 80% 用手機操控只有 20% 回電腦精修**，卻想擁有一座私人電影棚的創作者：

1. **80% 手機優先 PWA 導演台**：四主分頁介面（`靈感 Ideas` / `扣費核准 Approve` / `影片拆解 Breakdown` / `成片審片 Review`），支援摺疊機外螢幕↔內螢幕切換不丟草稿、Android 系統分享直達、以及免 AI 額度的 Telegram Bot / Webhook（Discord / ntfy / Bark）深層通知。
2. **20% 桌機無限節點畫布**：React Flow v12 直角折線節點鏈（`06·CAM` → `02·PRM`／`01·AST` → `03·IMG` → `04·VID` → `05·RES`），**運鏡折疊卡表（`06·CAM`）**預設將自動拆解的每鏡 60fps 運鏡基準卡收合於折疊表不佔畫布（按所屬提示詞分組、就地 60fps 動態預覽、點選直達右側編輯／標注待修、需要時可一鍵展開到畫布或收回；純視覺想像參考、生片絕不重複塞詞）、Renoise `@material` 參考卡免費縮圖預覽、全視窗提示詞放大編輯器（`Ctrl+S`／`Esc`）、手機友善 **「小手掌」雙指縮放畫布開關**、8 套一鍵電影工作流範本、SSE 秒級即時同步與 `409` 樂觀鎖防互蓋。
3. **26 支 MCP 工具 ＋ 手機人工扣費閘門、運鏡基準卡、連戲預覽與即時狀態欄**：讓你的 Agent 半夜幫你寫分鏡、鋪節點（推送多鏡提示詞**強制自動補掛每鏡 `06·CAM` 運鏡基準卡**）、跑免費報價，凡涉及真實扣費的生圖／生片任務一律停在手機「扣費核准」佇列；核准卡內建 **0 費用「本段運鏡基準卡」**（點任一分鏡膠囊即看 60fps 動態軌跡）與 **「前後兩鏡連戲預覽」**（上一鏡縮圖｜本鏡待跑｜下一鏡摘要 ＋ 日夜光影提醒）並同步附在 Telegram／Webhook 推播中；批核送出後全分頁頂部立即浮現 **常駐即時生成狀態欄**，即時追蹤三階段進度、百分比、已耗時與近期送出紀錄（支援一鍵審片與帶費用確認之重試）。
4. **四段想法演變編導**：從一句原始靈感草稿出發，依序走完 **正文（Prose）→ 劇本（Script）→ 分鏡表（Storyboard）→ 完整編譯提示詞（Compiled Prompts）** 四個階段，支援任意 OpenAI-Compatible 文字模型 API 與鎖定鏡次保護。
5. **開箱即用電影視覺與製片三件套**：**34 套實拍與動漫風格 × 32 種 60fps 動態運鏡圖解**、8 種畫幅比例分鏡視覺首幀牆、角色＋服裝＋道具雙庫合圖定妝，以及 **純 CPU FFmpeg 零扣費單集串片匯出 MP4**。
6. **黑白灰 × 沉穩拉絲暗金雙模式 UI ＋ 100% 雙語 `EN / 繁中` ＋ 多層景深視差**：支援「深黑暗金 ↔ 淺白暗金」與**全站無死角「英文 ↔ 繁體中文」**一鍵切換（完整覆蓋畫布、想法演變、34×32 風格運鏡庫、8 大範本、25 組模型與提示訊息）、三層 GPU 視差畫布；**免資料庫、零 Native Addon、常駐僅約 60 MB 記憶體**。

---

## 兩分鐘零扣費開箱體驗

> **開始前你需要準備什麼（白話說明）**：
> - **一台不會休眠的電腦或雲端 VPS**（1 核 512 MB–1 GB 記憶體就跑得動）——安裝步驟只需在這台電腦執行一次，裝好後日常 80% 都能直接用手機瀏覽器操控。
> - **Node.js `>= 22.12.0`**（或直接裝 **Docker Compose**，會自動打包 Node 22 + FFmpeg + `yt-dlp`）。
> - **免 API Key 就能全功能試玩**：生圖／生片與文字編導開箱預設皆為零扣費 **`mock` 沙盒模式**。

<details>
<summary><strong>第一次自架？30 秒白話名詞對照</strong></summary>

- **`.env` 檔**：專案根目錄裡的一個純文字設定檔（用記事本就能打開），裡面存放你的存取密碼與 API Key。
- **`STUDIO_AUTH_TOKEN`**：寫在 `.env` 裡的那串解鎖密碼（複製 `STUDIO_AUTH_TOKEN=` 後面的文字即可），貼到網頁鎖定畫面就能進入工作台。
- **PWA**：在手機瀏覽器把 HTTPS 網頁「加入主畫面」，就能像原生 App 一樣全螢幕操作。
- **MCP**：讓你的 AI Agent（Claude Code、Antigravity、Cursor、Codex、Hermes）直接操控這 26 支電影工作室工具的標準介面。
- **Tailscale Serve**：免費的私人加密通道，讓你的手機安全連回自己的電腦／VPS，不需要開任何公網防火牆埠。

</details>

### 方式一：交給你的 AI Agent 一鍵部署（最推薦）
把這個 GitHub 網址貼給你的 Agent，直接對它說：
> 「請閱讀這個 GitHub 專案裡的 `SKILL.md`，先幫我 `git clone` 並用零扣費 MOCK 模式把 Free Studio Canvas 裝到我的 VPS／電腦上、啟動服務並確認 `/api/health` 正常、設定 `STUDIO_AUTH_TOKEN`、把 26 支 MCP 工具接回給你，並教我怎麼用手機安全連進去。」

### 方式二：本機／VPS 一鍵安裝（需 Node `>= 22.12.0`；建議預裝 `ffmpeg` 以使用拉片與單集串片）
```bash
git clone https://github.com/Szrind/free-studio-canvas.git
cd free-studio-canvas
bash scripts/install.sh
npm start
```
啟動後先在該電腦開啟 `http://127.0.0.1:41730`，用文字編輯器打開專案根目錄的 `.env`，複製 `STUDIO_AUTH_TOKEN=` 後面的密碼貼入網頁鎖定畫面即可解鎖。
*（Windows 原生 PowerShell 免 Git Bash 安裝步驟請見 [`references/troubleshooting.md`](./references/troubleshooting.md#5-build-order-stdioproxy--windows-native-notes)；要改用手機操作請直接看 [`references/mobile-https-setup.md`](./references/mobile-https-setup.md)。）*

### 方式三：Docker Compose（內建 Node 22 + FFmpeg + 鎖版校驗 `yt-dlp`）
```bash
git clone https://github.com/Szrind/free-studio-canvas.git
cd free-studio-canvas
# 容器內部綁定 0.0.0.0，啟動前必須先產生一組存取密碼寫入 .env
grep -v '^STUDIO_AUTH_TOKEN=' .env.example > .env
printf 'STUDIO_AUTH_TOKEN=%s\n' "$(openssl rand -hex 24)" >> .env
chmod 600 .env
# Linux 主機請確保 ./data 目錄可供容器內非 root 使用者（uid 1000）寫入
mkdir -p data && sudo chown -R 1000:1000 data
docker compose up -d --build
```
啟動後從 `.env` 複製 `STUDIO_AUTH_TOKEN` 解鎖 `http://127.0.0.1:41730`，接著依 [`references/mobile-https-setup.md`](./references/mobile-https-setup.md) 接上 Tailscale Serve 或 Cloudflare Tunnel 即可用手機操控。

---

## 26 支 MCP 工具一覽

可透過 Streamable HTTP（本機 `http://127.0.0.1:41730/mcp` 或遠端 `YOUR_STUDIO_URL/mcp`，其中 `YOUR_STUDIO_URL` 已含協定如 `https://studio.yourdomain.com`）或 stdio 代理（`npm run mcp:stdio`，與 HTTP 共用完全相同的嚴格輸入驗證與輸出契約）接入。各家 Agent 即貼即用設定檔見 [`references/mcp-client-configs.md`](./references/mcp-client-configs.md)。

- **專案與無限畫布（7 支）**：`list_projects`、`create_project`、`get_project_state`、`get_canvas`、`upsert_nodes`、`connect_edges`、`import_asset`
- **拉片復刻、扣費審核與媒體讀取（6 支）**：`analyze_reference_video`、`build_canvas_from_analysis`、`quote_generation`、`run_node`、`get_job_status`、`get_media_path`
- **四段想法演變編導（6 支）**：`list_ideas`、`get_idea_bundle`、`create_idea`、`patch_idea_stage`、`run_idea_stage`、`export_idea_prompts_to_canvas`
- **電影風格 × 運鏡圖解庫（2 支）**：`list_style_presets`、`set_project_style`
- **進階製片三件套（5 支）**：`generate_shot_keyframes`、`assemble_episode_video`、`list_episode_assemblies`、`list_renoise_subjects`、`composite_character_prop`

---

## 接上你自己的 API 與手機連線

- **四段文字編導（想法演變）**：支援任意 **OpenAI-Compatible API**（`.env` 填 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`，通吃 OpenAI / OpenRouter / Gemini / DeepSeek / Venice / 本機 Ollama）。
- **內建參考生圖／生片驅動（無商業合作、非綁定平台）**：專案內建的 **Venice AI**（API Key）與 **Renoise AI**（網頁內一鍵 OAuth 2.1 授權）驅動與工作流範本，單純是因為作者本人平常就是用自己這兩個平台的帳號來搭建與測試整套流程，因此直接保留作為可運作的參考範例——**無任何業配、不強制綁定，倉庫內也絕不含任何金鑰**；你可以完全不填（先用零扣費 `mock` 沙盒全功能試玩），或只填其中一家。
- **想換成你自己的平台（Fal.ai、Replicate、Kling、Runway、Veo 或本機 ComfyUI）？**：所有模型預設都在純 JSON（`config/presets.json`）並抽離成乾淨的 `MediaProvider` 介面，直接把 [`references/custom-provider-guide.md`](./references/custom-provider-guide.md) 交給你的 AI Agent 就能快速接入。
- **手機 HTTPS 安全連線**：請務必設定 `STUDIO_AUTH_TOKEN`，切勿把未設密碼的服務暴露到公網！推薦搭配 **Tailscale Serve**（私網免開公網埠）或 **Cloudflare Tunnel**，詳細步驟見 [`references/mobile-https-setup.md`](./references/mobile-https-setup.md)。
- **各家 Agent MCP 設定範本**：見 [`references/mcp-client-configs.md`](./references/mcp-client-configs.md)。

---

## 安全與法律聲明

1. **API 計費與額度管控**：系統開箱預設為零扣費 `mock` 模式；切換至 `live` 模式後會呼叫您自行設定的第三方 API 並由您自行負擔費用。請務必在各 API 平台後台設定每月消費上限。
2. **遠端存取安全防護**：伺服器預設僅綁定 `127.0.0.1`，主動攔截未授權的外部跨站請求（`403 FORBIDDEN_ORIGIN`）、停用易外洩至日誌的 API `?token=` 查詢參數認證，且若非本機綁定卻未設 `STUDIO_AUTH_TOKEN` 會自動阻擋啟動。請務必全程設定 `STUDIO_AUTH_TOKEN` 並搭配 **Tailscale Serve** 或 **Cloudflare Tunnel**（[`references/mobile-https-setup.md`](./references/mobile-https-setup.md)）。
3. **著作權與拉片規範**：選配的 `yt-dlp` / FFmpeg 影片拆解工具不含任何 DRM 繞過功能，並內建外部網址 SSRF 私網防護；使用者須自行遵守來源平台條款與當地著作權法規。

---

## 安全守則、貢獻指南與授權條款

- **安全政策與漏洞回報**：請見 [`SECURITY.md`](./SECURITY.md)（包含公網防護、憑證隔離與 GitHub 私密漏洞通報管道）。
- **貢獻與擴充指南**：歡迎提交新媒體驅動、翻譯或修補 PR，詳見 [`CONTRIBUTING.md`](./CONTRIBUTING.md)。
- **授權條款**：本專案採用 [Apache License 2.0](./LICENSE) 開源授權。
