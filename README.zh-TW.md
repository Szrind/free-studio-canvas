<div align="center">

# Free Studio Canvas（自由電影畫布）

**專為「80% 手機操控 × 20% 電腦精修」打造的超輕量自託管 AI 電影工作室、無限節點畫布與 26 工具 MCP 服務器**

[English](./README.md) · [繁體中文](./README.zh-TW.md) · [給 AI Agent 讀的安裝技能 (`SKILL.md`)](./SKILL.md)

[![CI](https://github.com/Szrind/free-studio-canvas/actions/workflows/ci.yml/badge.svg)](https://github.com/Szrind/free-studio-canvas/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache--2.0-B3924D.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/Node-%3E%3D20-18181C.svg)](#兩分鐘零扣費開箱體驗)
[![MCP Tools](https://img.shields.io/badge/MCP%20Tools-26-B3924D.svg)](#接上你自己的-api-與手機連線)

</div>

> [!IMPORTANT]
> **官方版本永久免費開源（Apache-2.0）**：如果你是花錢買到這個檔案，代表你買貴了——這裡才是免費正版源頭。
>
> **創作者主導・Agent-First 聲明**：本專案由獨立創作者與 AI Agent 協作打造並依現狀（As-Is）免費分享，不提供一對一免費除錯或代架設服務。既然我們都擁有自己的 AI Agent（Claude Code、Antigravity、Cursor、Codex、OpenClaw／Hermes 等），**請直接把本倉庫網址貼給你的 AI Agent，叫它照 `SKILL.md` 幫你安裝、除錯或擴充新算力 API**。

---

## 實機介面預覽｜80% 手機操控 × 20% 桌機暗金工作台

<p align="center">
  <img src="./docs/screenshots/desktop-canvas-dark.jpg" alt="Free Studio Canvas — 黑白灰 × 拉絲暗金無限節點畫布與三層視差" width="100%" />
  <br />
  <sub><em>20% 桌機視角 — 黑白灰 × 沉穩拉絲暗金無限節點畫布、三層 GPU 景深視差、一鍵切換「深黑 ↔ 淺白暗金」與極克制 LIVE 紅點。</em></sub>
</p>

### 80% 手機優先導演台（支援摺疊機與全螢幕 PWA）

| 32 種動態運鏡預覽（實機錄屏） | 四段想法演變編導 | 一鍵貼連結拉片拆解 | 雙模式配色與人工核准設定 |
| :---: | :---: | :---: | :---: |
| <img src="./docs/screenshots/mobile-camera-motions.gif" width="210" alt="手機動態運鏡預覽 GIF" /> | <img src="./docs/screenshots/mobile-idea-evolution.jpg" width="210" alt="手機想法演變" /> | <img src="./docs/screenshots/mobile-replication.jpg" width="210" alt="手機拉片復刻" /> | <img src="./docs/screenshots/mobile-settings-dual-theme.jpg" width="210" alt="手機雙模式與安全設定" /> |

### 20% 桌機進階視角

| 32 種 60fps 電影鏡頭運鏡圖解庫 | 純 CPU FFmpeg 復刻工作室＆資產匯入 |
| :---: | :---: |
| <img src="./docs/screenshots/desktop-camera-motions.jpg" alt="桌機 32 運鏡圖解庫" /> | <img src="./docs/screenshots/desktop-replication.png" width="320" alt="桌機復刻工作室" /> |

---

## 為什麼做 Free Studio Canvas？

給同樣**手上有 API、有自己的 AI Agent、有一台常開 VPS 或家中電腦、平常 80% 用手機操控只有 20% 回電腦精修**，卻想擁有一座私人電影棚的創作者：

1. **80% 手機優先 PWA 導演台**：四主分頁薄殼（`想法演變` / `扣費審核` / `拉片復刻` / `21:9 六關微步審片室`），支援摺疊機外屏↔內屏切換不丟草稿、Android 系統分享直達、以及零 LLM 的 Telegram Bot / Webhook（Discord / ntfy / Bark）深層通知。
2. **20% 桌機無限節點畫布**：React Flow v12 直角折線節點鏈（`01·AST` → `02·PRM` → `03·IMG` → `04·VID` → `05·RES`）、8 套一鍵電影工作流範本、SSE 秒級即時同步與 `409` 樂觀鎖防互蓋。
3. **26 支 MCP 工具 ＋ 手機人工扣費閘門**：讓你的 Agent 半夜幫你寫分鏡、鋪節點、跑免費報價，但只要涉及真實扣費的生圖／生片任務，**一律停在手機「待審核佇列」**，等你拇指按核准才會扣款。
4. **開箱即用電影視覺與製片三件套**：**34 套實拍與動漫風格 × 32 種 60fps 動態運鏡圖解**、8 種畫幅比例分鏡視覺首幀牆、雙庫角色＋道具合圖減負，以及 **VPS 純 CPU FFmpeg 零扣費單集串片匯出 MP4**。
5. **黑白灰 × 沉穩拉絲暗金雙模式 UI ＋ 雙語 `EN / 繁中` ＋ 多層景深視差**：支援「深黑暗金 ↔ 淺白暗金」與「英文 ↔ 繁體中文（依瀏覽器自動偵測）」一鍵切換、三層 GPU 視差畫布；**免資料庫、零 Native Addon、常駐僅約 60 MB 記憶體**。

---

## 兩分鐘零扣費開箱體驗

### 方式一：交給你的 AI Agent 一鍵部署（最推薦）
把這個 GitHub 網址貼給你的 Agent，直接對它說：
> 「請閱讀這個倉庫裡的 `SKILL.md`，先用零扣費 MOCK 模式幫我把 Free Studio Canvas 裝到我的 VPS／電腦上、產生存取密碼 `STUDIO_AUTH_TOKEN`、把 26 支 MCP 工具接回給你，並告訴我怎麼用手機安全連進去。」

### 方式二：本機／VPS 一鍵安裝（需 Node >= 20；建議預裝 `ffmpeg` 以使用拉片與單集串片）
```bash
git clone https://github.com/Szrind/free-studio-canvas.git
cd free-studio-canvas
bash scripts/install.sh
npm start
```
啟動後開啟 `http://127.0.0.1:41730`（若安裝腳本已自動在 `.env` 產生 `STUDIO_AUTH_TOKEN`，請從 `.env` 複製該密碼貼入網頁解鎖）。預設生圖／生片與文字編導皆為 **MOCK 零扣費模式**，不填任何 API Key 也能完整試玩所有畫面、跑 FFmpeg 串片與測試 26 支 MCP。

### 方式三：Docker Compose（內建 Node 22 + FFmpeg + yt-dlp）
```bash
# 容器內部綁定 0.0.0.0，啟動前必須先產生一組存取密碼寫入 .env
grep -v '^STUDIO_AUTH_TOKEN=' .env.example > .env
printf 'STUDIO_AUTH_TOKEN=%s\n' "$(openssl rand -hex 24)" >> .env
docker compose up -d --build
```
啟動後從 `.env` 複製 `STUDIO_AUTH_TOKEN` 即可解鎖 `http://127.0.0.1:41730`。

---

## 接上你自己的 API 與手機連線

- **四段文字編導（想法演變）**：支援任意 **OpenAI-Compatible API**（`.env` 填 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`，通吃 OpenAI / OpenRouter / Gemini / DeepSeek / Venice / 本機 Ollama）。
- **內建生圖／生片算力**：內建 **Venice AI**（API Key）與 **Renoise AI**（網頁內一鍵 OAuth 2.1 授權）；想接 Fal.ai、Replicate、Kling、Runway、Veo 或本機 ComfyUI？把 [`references/custom-provider-guide.md`](./references/custom-provider-guide.md) 交給你的 Agent 即可快速擴充。
- **手機 HTTPS 安全連線**：請勿把未設 `STUDIO_AUTH_TOKEN` 的服務直接裸露到公網！推薦搭配 **Tailscale Serve**（私網免開公網埠）或 **Cloudflare Tunnel**，詳細步驟見 [`references/mobile-https-setup.md`](./references/mobile-https-setup.md)。
- **各家 Agent MCP 設定範本**：見 [`references/mcp-client-configs.md`](./references/mcp-client-configs.md)。

---

## 安全守則、貢獻指南與授權條款
- **安全政策與防呆檢查**：請見 [`SECURITY.md`](./SECURITY.md)（包含公網防護、憑證隔離與回報管道）。
- **貢獻與擴充指南**：歡迎提交新算力驅動、翻譯或修補 PR，詳見 [`CONTRIBUTING.md`](./CONTRIBUTING.md)。
- **授權條款**：本專案採用 [Apache License 2.0](./LICENSE) 開源授權。
