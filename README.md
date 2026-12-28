<div align="center">

# Free Studio Canvas

**A Mobile-First (80% Phone / 20% Desktop) Self-Hosted AI Filmmaking Studio, Infinite Node Canvas & 26-Tool MCP Server for Your Personal AI Agents**

[English](./README.md) · [繁體中文](./README.zh-TW.md) · [Agent Skill (`SKILL.md`)](./SKILL.md)

[![CI](https://github.com/Szrind/free-studio-canvas/actions/workflows/ci.yml/badge.svg)](https://github.com/Szrind/free-studio-canvas/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache--2.0-B3924D.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.12-18181C.svg)](#quick-start-zero-cost-sandbox-in-2-minutes)
[![MCP Tools](https://img.shields.io/badge/MCP%20Tools-26-B3924D.svg)](#26-mcp-tools-for-your-ai-agent)
[![Memory](https://img.shields.io/badge/Footprint-~60MB%20RAM-18181C.svg)](#why-free-studio-canvas)

</div>

> [!IMPORTANT]
> **100% Free & Open Source (Apache-2.0)**: The official **Free Studio Canvas** is permanently free here on GitHub. If someone charged you money to download these files, you were overcharged — this repository is the free original source.
>
> **Creator-Built, Agent-First & As-Is**: Built by an independent filmmaker collaborating with AI agents, shared freely *as-is* without 1-on-1 free tech support. Since this studio is built for creators who already run an AI Agent (Claude Code, Antigravity, Cursor, Codex, OpenClaw/Hermes, etc.), **paste this repository URL to your own AI Agent and ask it to install, troubleshoot, or extend it for you**.

---

## Visual Tour — 80% Mobile PWA × 20% Desktop Atelier

<p align="center">
  <img src="./docs/screenshots/desktop-canvas-dark.jpg" alt="Free Studio Canvas — Monochrome & Brushed Antique Gold Infinite Node Canvas with Multi-Layer Parallax" width="100%" />
  <br />
  <sub><em>20% Desktop Mode — Monochrome &amp; Brushed Antique Gold infinite node canvas with 3-layer GPU depth parallax, Dark ↔ Light instant toggle, and restrained status indicators.</em></sub>
</p>

### 80% Mobile Director Shell (Phone / Foldable PWA)

| 34 Looks × 32 Motions (Animated) | 4-Stage Idea Evolution | One-Tap Video Replication | Dual-Theme & Safety Controls |
| :---: | :---: | :---: | :---: |
| <img src="./docs/screenshots/mobile-camera-motions.webp" width="210" alt="Mobile Film Looks and Live Camera Motions Preview" /> | <img src="./docs/screenshots/mobile-idea-evolution.jpg" width="210" alt="Mobile Idea Evolution" /> | <img src="./docs/screenshots/mobile-replication.jpg" width="210" alt="Mobile Video Replication" /> | <img src="./docs/screenshots/mobile-settings-dual-theme.jpg" width="210" alt="Mobile Dual Theme & Cost Guard Settings" /> |

### 20% Desktop Director Workbench

<p align="center">
  <img src="./docs/screenshots/desktop-camera-deck-en.jpg" alt="Free Studio Canvas v0.1.8 — Collapsible Camera Card Table & Full English UI" width="100%" />
  <br />
  <sub><em>New in v0.1.8 — Full English UI coverage &amp; <strong>Collapsible Camera Card Table (<code>06·CAM</code>)</strong>: auto-parsed multi-shot camera guides stay neatly folded off-canvas by default, expanding on demand with inline 60fps viewfinders and one-click Inspector editing.</em></sub>
</p>

| 34 Film & Anime Visual Looks (21:9 Stills) | 32 Animated Cinema Camera Viewfinders |
| :---: | :---: |
| <img src="./docs/screenshots/desktop-film-looks.jpg" alt="Desktop 34 Film and Anime Visual Style Library" /> | <img src="./docs/screenshots/desktop-camera-motions.jpg" alt="Desktop 32 Camera Motions Viewfinder Library" /> |

| Production Studio (Compositor & Free MP4 Export) | FFmpeg Video Replication & Asset Importer |
| :---: | :---: |
| <img src="./docs/screenshots/desktop-production-studio.jpg" alt="Desktop Production Studio Character and Prop Compositor" /> | <img src="./docs/screenshots/desktop-replication.png" width="320" alt="Desktop Video Replication Drawer" /> |

---

## Why Free Studio Canvas?

Most AI node tools (like ComfyUI) assume you sit at a desktop GPU all day. Cloud AI video SaaS platforms lock your assets behind steep monthly subscriptions and can't talk to your own AI Agent.

**Free Studio Canvas** is built for indie AI filmmakers who have **their own APIs, their own AI Agent, an always-on VPS or home PC, and operate 80% from their phone & 20% from their desktop**:

| Capability | What You Get Out of the Box |
| --- | --- |
| **80% Mobile-First PWA** | Dedicated 4-tab mobile shell (`Ideas` / `Approve` / `Breakdown` / `Review`), fold-friendly zero-state-loss layout, Android Share Target, and zero-LLM deep-link mobile push via Telegram Bot API or Webhook (Discord / ntfy / Bark). |
| **20% Desktop Infinite Canvas** | React Flow v12 orthogonal stepped-polyline node graph (`06·CAM` → `02·PRM` / `01·AST` → `03·IMG` → `04·VID` → `05·RES`), **Collapsible Camera Card Table (`06·CAM`)** that folds auto-parsed per-shot 60fps camera guides neatly off-canvas by default (grouped by prompt, inline 60fps viewfinder preview, one-click Inspector edit, optional `On Canvas` / `Fold Canvas` toggle, visual reference only and never duplicated into rendered prompts), free cached previews for Renoise `@material` reference cards, full-viewport expandable prompt editor (`Ctrl+S` / `Esc`), mobile-friendly **Hand Pinch-to-Zoom** canvas control, 8 one-click filmmaking templates, real-time SSE sync, and optimistic locking (`409 REVISION_CONFLICT`). |
| **26 MCP Tools + Human Cost Gate** | Let your AI Agent write storyboards, lay out nodes (with **mandatory auto-attached `06·CAM` camera reference cards**), and estimate quotes overnight — **paid image/video runs automatically pause in your mobile `Approve` queue (`AWAITING_APPROVAL`)** with a **zero-cost Camera Guide strip** (tap any shot pill to watch its 60fps motion diagram) and a **Prev / Current / Next Continuity Strip** (static thumbnails + day/night lighting shift cues, plus adjacent-shot summaries in Telegram/Webhook alerts). Once approved, a **persistent live generation status bar** tracks stage, progress %, elapsed time, and recent results (with 1-tap Review & cost-guarded Retry) across every tab. |
| **4-Stage Idea Evolution** | Turn a raw idea draft through 4 structured stages (**Prose → Script → Storyboard → Compiled Prompts**) powered by **any OpenAI-Compatible LLM API** (OpenAI, OpenRouter, Gemini, DeepSeek, Venice, or local Ollama) with locked-shot protection and 3-way diff merge. |
| **Cinema Visual Library & Production Suite** | **34 film & anime looks × 32 live 60fps animated camera-motion diagrams**, 8-aspect-ratio Storyboard Keyframe Wall, dual-library Character + Prop Compositor, and **zero-cost local CPU FFmpeg Episode Assembler** (hard cut / fade-to-black / crossfade MP4 export). |
| **Monochrome & Brushed Antique Gold UI** | Dual-mode **Dark Gold ↔ Light Alabaster Gold** & **100% Bilingual `EN / 繁體中文`** coverage across every view, modal, style preset, template, and toast with auto-detect + one-click switcher, multi-layer GPU depth parallax (`0.14x` → `0.34x` → `0.72x` → `1.0x`), zero database, zero native Node addons, **~60 MB RAM**. |

---

## Quick Start (Zero-Cost Sandbox in 2 Minutes)

> **Before You Start (Plain-English Prerequisites)**:
> - **An always-on computer or small VPS** (even 1 vCPU / 512 MB–1 GB RAM is enough) — installation runs once on that computer; afterwards you control 80% of daily filmmaking right from your phone browser.
> - **Node.js `>= 22.12.0`** (or **Docker Compose**, which bundles Node 22 + FFmpeg + `yt-dlp` automatically).
> - **Zero API spend needed to try it**: both **Media Generation** and **Idea Evolution** start in free **`mock` mode**.

<details>
<summary><strong>New to self-hosting? 30-second plain-English glossary</strong></summary>

- **`.env` file**: A plain text file in the project folder that stores your settings and passwords (you can open it with any text editor like Notepad).
- **`STUDIO_AUTH_TOKEN`**: The unlock password stored inside `.env` (after `STUDIO_AUTH_TOKEN=`). Copy it once into the web lock screen so nobody else can access your studio.
- **PWA (Progressive Web App)**: Adding the HTTPS webpage to your phone's home screen so it opens full-screen like a native app.
- **MCP (Model Context Protocol)**: The universal plug that lets your AI Agent (Claude Code, Cursor, Antigravity, Codex, Hermes) control the 26 studio tools directly.
- **Tailscale Serve**: A free private encrypted tunnel that connects your own phone and computer without opening any public firewall ports.

</details>

### Option 1 · Agent-Installable Skill (Recommended)
Paste this repository link to your AI Agent (Claude Code, Antigravity, Cursor, Codex, OpenClaw/Hermes) and say:
> *"Read `SKILL.md` in this repository, clone and install Free Studio Canvas on my machine/VPS in zero-cost MOCK mode, start the service and verify `/api/health`, set up `STUDIO_AUTH_TOKEN`, connect the 26 MCP tools to yourself, and walk me through connecting my phone via HTTPS."*

### Option 2 · Bare-Metal Node (`>= 22.12.0`; install `ffmpeg` for replication & MP4 assembly)
```bash
git clone https://github.com/Szrind/free-studio-canvas.git
cd free-studio-canvas
bash scripts/install.sh
npm start
```
Open `http://127.0.0.1:41730` on that computer, open the generated `.env` text file, and paste the `STUDIO_AUTH_TOKEN` value into the lock screen.
*(On native Windows PowerShell without Git Bash, see [`references/troubleshooting.md`](./references/troubleshooting.md#5-build-order-stdioproxy--windows-native-notes). To open it from your phone, jump straight to [`references/mobile-https-setup.md`](./references/mobile-https-setup.md).)*

### Option 3 · Docker Compose (Includes Node 22 + FFmpeg + pinned `yt-dlp`)
```bash
git clone https://github.com/Szrind/free-studio-canvas.git
cd free-studio-canvas
# Required for Docker (container binds 0.0.0.0 internally): generate an access token
grep -v '^STUDIO_AUTH_TOKEN=' .env.example > .env
printf 'STUDIO_AUTH_TOKEN=%s\n' "$(openssl rand -hex 24)" >> .env
chmod 600 .env
# On Linux hosts, ensure ./data is writable by the non-root container user (uid 1000)
mkdir -p data && sudo chown -R 1000:1000 data
docker compose up -d --build
```
Copy `STUDIO_AUTH_TOKEN` from `.env` to unlock `http://127.0.0.1:41730` — then pair with **Tailscale Serve** or **Cloudflare Tunnel** ([`references/mobile-https-setup.md`](./references/mobile-https-setup.md)) to control your studio from your phone.

---

## 26 MCP Tools for Your AI Agent

Connect via Streamable HTTP (`http://127.0.0.1:41730/mcp` locally or `YOUR_STUDIO_URL/mcp` remotely, where `YOUR_STUDIO_URL` already includes the scheme such as `https://studio.yourdomain.com`) or stdio proxy (`npm run mcp:stdio` — shares the exact same validation and output schema). Ready-to-paste configs for Claude Code, Antigravity, Cursor, Codex, and Hermes live in [`references/mcp-client-configs.md`](./references/mcp-client-configs.md).

- **Projects & Infinite Canvas (7)**: `list_projects`, `create_project`, `get_project_state`, `get_canvas`, `upsert_nodes`, `connect_edges`, `import_asset`
- **Replication, Paid Runs & Media (6)**: `analyze_reference_video`, `build_canvas_from_analysis`, `quote_generation`, `run_node`, `get_job_status`, `get_media_path`
- **4-Stage Idea Evolution (6)**: `list_ideas`, `get_idea_bundle`, `create_idea`, `patch_idea_stage`, `run_idea_stage`, `export_idea_prompts_to_canvas`
- **Visual Style & Camera Motions (2)**: `list_style_presets`, `set_project_style`
- **Advanced Production Suite (5)**: `generate_shot_keyframes`, `assemble_episode_video`, `list_episode_assemblies`, `list_renoise_subjects`, `composite_character_prop`

---

## Bring Your Own APIs & Providers

- **Text Director (Idea Evolution)**: Works out of the box with **any OpenAI-Compatible API** (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` in `.env`).
- **Reference Live Media Drivers (No Affiliation / Not Locked-In)**: The bundled **Venice AI** (`VENICE_API_KEY`) and **Renoise AI** (official MCP OAuth 2.1 login) drivers and workflow templates are simply the two platforms the author personally uses to build and test this studio — **no sponsorship, no vendor lock-in, and no credentials bundled**. You can configure zero (full free `mock` sandbox), one, or both.
- **Using Fal.ai, Replicate, Kling, Runway, Veo, or local ComfyUI instead?** Because presets live in pure JSON (`config/presets.json`) behind a clean `MediaProvider` interface, hand [`references/custom-provider-guide.md`](./references/custom-provider-guide.md) to your AI Agent to wire up your own platform in minutes.
- **Mobile Push Notifications**: Set `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` or `NOTIFY_WEBHOOK_URL` (Discord / ntfy / Bark / Slack).

---

## Security & Legal Disclaimers

1. **API Billing & Cost Control**: The app starts in zero-cost `mock` mode. Switching to `live` mode calls your configured third-party APIs at your own expense. Always set hard monthly spending caps on your API provider dashboards.
2. **Remote Access Security**: By default the server binds strictly to `127.0.0.1`, blocks unauthorized cross-origin browser requests (`403 FORBIDDEN_ORIGIN`), disables URL `?token=` API query auth, and refuses to start on non-localhost bindings without `STUDIO_AUTH_TOKEN`. Always set `STUDIO_AUTH_TOKEN` and pair with **Tailscale Serve** or **Cloudflare Tunnel** ([`references/mobile-https-setup.md`](./references/mobile-https-setup.md)).
3. **Copyright & Replication**: The optional `yt-dlp` / FFmpeg analysis tools contain no DRM circumvention and enforce SSRF protection on external URLs. Users are solely responsible for complying with platform terms and local copyright law.

---

## Security, Contributing & License

- **Security Policy**: Read [`SECURITY.md`](./SECURITY.md) for deployment checklists, token hygiene, and GitHub Private Vulnerability Reporting.
- **Contributing**: PRs for new media provider drivers, translations, and bug fixes are welcome — see [`CONTRIBUTING.md`](./CONTRIBUTING.md).
- **License**: Licensed under the [Apache License 2.0](./LICENSE).
