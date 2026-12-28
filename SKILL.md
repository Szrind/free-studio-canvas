---
name: free-studio-canvas
description: Deploy, configure, operate, and extend Free Studio Canvas — a lightweight (~60 MB RAM), self-hosted, mobile-first (80% phone PWA / 20% desktop infinite node canvas) AI filmmaking studio with 26 MCP tools, 4-stage Idea Evolution, 21:9 cinema review room, 34x32 visual style & camera motion library, zero-cost FFmpeg episode assembly, and human-in-the-loop cost approval gates. Use whenever the user asks to install Free Studio Canvas on their VPS/PC, connect their phone over Tailscale/Tunnel, collaborate on scripts/storyboards/canvases via MCP, or add a custom image/video provider adapter.
---

# Free Studio Canvas — Agent Skill & Director Playbook

**Free Studio Canvas** turns any always-on VPS or desktop PC + your own LLM/media APIs + your own AI Agent into a private, zero-subscription AI movie studio designed for **80% mobile control & 20% desktop node-canvas precision**.

## Quick Routing (Pick Your Mode)

| User Goal | Mode | Reference File |
| --- | --- | --- |
| First-time install, Docker/Node setup, `.env`, phone PWA HTTPS | **Mode 1 · Bootstrap & Mobile Setup** | `references/mobile-https-setup.md` |
| Connect Claude Code, Antigravity, Cursor, Codex, or Hermes to the 26 MCP tools | **Mode 2 · MCP Director Collaboration** | `references/mcp-client-configs.md` |
| Add Fal.ai, Replicate, Kling, Runway, Veo, or local ComfyUI as a media engine | **Mode 3 · Extend Custom Provider** | `references/custom-provider-guide.md` |
| Keep VPS alive (`systemd`), fix OAuth/SSE/Docker/FFmpeg/Windows errors | **Mode 4 · Troubleshooting & Always-On VPS** | `references/troubleshooting.md` |

---

## Mode 1 · Bootstrap & Mobile Setup (Safe Zero-Cost First Run)

Follow these exact steps when helping a user install Free Studio Canvas on their always-on VPS or desktop PC:

1. **Clone the repository and detect the host environment**
   ```bash
   git clone https://github.com/Szrind/free-studio-canvas.git
   cd free-studio-canvas
   ```
   - Check `node -v` (requires **Node >= 22.12.0**), `ffmpeg -version`, `yt-dlp --version`, or `docker compose version`.

2. **Install & build in zero-cost MOCK mode (keep `PROVIDER_MODE=mock` and `IDEA_AGENT_MODE=mock`)**
   - **Docker Compose path (includes Node 22 + FFmpeg + pinned yt-dlp)**:
     ```bash
     grep -v '^STUDIO_AUTH_TOKEN=' .env.example > .env
     printf 'STUDIO_AUTH_TOKEN=%s\n' "$(openssl rand -hex 24)" >> .env
     chmod 600 .env
     mkdir -p data && sudo chown -R 1000:1000 data   # Linux hosts (container runs as non-root uid 1000)
     docker compose up -d --build
     ```
   - **Bare-metal Node path (lowest memory, ~60 MB RAM)**:
     - Linux / macOS: run `bash scripts/install.sh` (automatically generates `STUDIO_AUTH_TOKEN` in `.env`, installs locked deps with `npm ci`, builds, and runs the authenticated zero-cost E2E + 26-tool MCP contract suite).
     - Native Windows PowerShell: see `references/troubleshooting.md` §5 for the 1-line token generator + `npm ci; npm run build`.

3. **Start the server and verify readiness**
   - `scripts/install.sh` builds and tests the app — **it does not leave the daemon running**.
   - On an always-on Linux VPS, install and start the `systemd` unit in `references/troubleshooting.md` §1 so closing SSH never stops the studio (or use `docker compose up -d`).
   - For local desktop quick testing, start in a dedicated terminal/background process with `npm start`.
   - Wait until the health endpoint responds (`ok: true`, `presetCount: 25`):
     ```bash
     for i in $(seq 1 15); do
       curl -fsS http://127.0.0.1:41730/api/health && break
       sleep 1
     done
     ```

4. **Wire the user's own APIs (only what they have)**
   - **4-Stage Idea Evolution (text director)**: Set `IDEA_AGENT_MODE=live`, `LLM_BASE_URL`, `LLM_API_KEY`, and `LLM_MODEL` in `.env` (works with OpenAI, OpenRouter, Gemini OpenAI endpoint, DeepSeek, Venice text models, or local Ollama/vLLM).
   - **Media Generation (optional — Venice AI & Renoise AI are included purely as reference drivers the author built and tested templates with; no affiliation or lock-in)**:
     - Venice AI: set `VENICE_API_KEY` in `.env` (`chmod 600 .env`).
     - Renoise AI: click **Provider Connections & Balances** (`平台餘額`) **→ Connect Renoise** in the web UI for official OAuth 2.1 login.
     - Other platforms (Fal / Replicate / Kling / ComfyUI): jump to **Mode 3**.
   - **Mobile Push Notifications (optional, zero-LLM)**: Set `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` (or `NOTIFY_WEBHOOK_URL` for Discord/ntfy/Bark) and `PUBLIC_BASE_URL`, then restart the server.

5. **Enable 80% Mobile PWA Access Safely**
   - Always keep a strong `STUDIO_AUTH_TOKEN` set (even on localhost) and keep `BIND_HOST=127.0.0.1`.
   - Expose remotely over **Tailscale Serve** (private tailnet HTTPS, recommended) or **Cloudflare Tunnel / Caddy HTTPS**. See `references/mobile-https-setup.md`.
   - **NEVER** expose an unauthenticated server on `0.0.0.0` (the server blocks startup automatically with `[SECURITY BLOCK] Refusing to bind 0.0.0.0 without STUDIO_AUTH_TOKEN.`).

6. **Register the 26 MCP tools in the user's Agent**
   - Connect via Streamable HTTP (`http://127.0.0.1:41730/mcp` locally or `YOUR_STUDIO_URL/mcp` remotely — `YOUR_STUDIO_URL` already includes the scheme, e.g. `https://studio.yourdomain.com` — with `Authorization: Bearer <STUDIO_AUTH_TOKEN>`) or stdio proxy (`npm run mcp:stdio`, which forwards directly to `/mcp` with identical input/output contracts). Copy templates from `references/mcp-client-configs.md`.

---

## Mode 2 · MCP Director Collaboration (26 Tools)

Free Studio Canvas exposes **26 MCP tools** over `/mcp` (Streamable HTTP) and stdio proxy (both share the exact same strict Zod + unknown-key validation and output schema):

- **Projects & Infinite Canvas (7)**: `list_projects`, `create_project`, `get_project_state`, `get_canvas`, `upsert_nodes`, `connect_edges`, `import_asset`
- **Replication, Paid Runs & Media (6)**: `analyze_reference_video`, `build_canvas_from_analysis`, `quote_generation`, `run_node`, `get_job_status`, `get_media_path`
- **4-Stage Idea Evolution (6)**: `list_ideas`, `get_idea_bundle`, `create_idea`, `patch_idea_stage`, `run_idea_stage`, `export_idea_prompts_to_canvas`
- **34x32 Visual Style & Camera Library (2)**: `list_style_presets`, `set_project_style`
- **Advanced Production Suite (5)**: `generate_shot_keyframes`, `assemble_episode_video`, `list_episode_assemblies`, `list_renoise_subjects`, `composite_character_prop`

### Six Iron Guardrails (NEVER Violate)
1. **Optimistic Locking**: Always call `get_canvas` before `upsert_nodes` or `connect_edges` and pass the latest `expectedRevision`. On `409 REVISION_CONFLICT`, re-read and merge — never blind-overwrite user edits.
2. **Mandatory Per-Shot Camera Reference Cards (`06·CAM`)**: Never push a multi-shot prompt as plain text alone. Before calling `upsert_nodes` on a multi-shot prompt, call `list_style_presets` and attach one `camera_motion` (`06·CAM`) node per shot connected to the prompt's `camera_ref` handle (visual guide only — `jobRunner` never duplicates it into the rendered video prompt, and the UI automatically folds `06·CAM` cards into the Collapsible Camera Card Table so the canvas stays uncluttered). If omitted on a multi-shot timestamped prompt, the server auto-infers and attaches `camera_motion` nodes as a safety net (unless `autoAttachCameraCards: false` is explicitly passed).
3. **Human-in-the-Loop Cost Gate**: Never disable `requireApprovalForPaidRuns` unless the user explicitly asks. When you call `run_node` in `live` mode, it enters `AWAITING_APPROVAL` and notifies the user's phone for one-tap confirmation; a zero-cost Prev/Current/Next `continuityContext` preview (static thumbnails + prompt/lighting summaries) is dynamically attached in the mobile/desktop approval cards, Telegram/Webhook notifications, REST `202` response, and MCP `get_project_state` / `get_job_status`. Always call `quote_generation` (or `dryRun: true`) before paid generation.
4. **Verbatim Prompts & Locked Shots**: Never silently rewrite or "polish" finalized user prompts, and never modify or delete shots marked `approved_locked`.
5. **Zero Secret Exposure**: Never print, log, or commit `.env`, `STUDIO_AUTH_TOKEN`, `VENICE_API_KEY`, `LLM_API_KEY`, `TELEGRAM_BOT_TOKEN`, or `.renoise-oauth.json`.
6. **Zero-Cost Verification**: Always verify changes using `PROVIDER_MODE=mock` / `IDEA_AGENT_MODE=mock`, free quote endpoints, `npm run smoke-test`, and `npm run test:mcp-contract`.

---

## Mode 3 · Extend Custom Media Providers

When a user owns APIs not bundled by default (e.g. Fal.ai, Replicate, Kling, Runway, Google Veo, or local ComfyUI), read `references/custom-provider-guide.md` and implement a clean `MediaProvider` adapter under `server/src/providers/`, register presets in `config/presets.json`, run `npm run build && npm run smoke-test && npm run test:mcp-contract` from the **repository root** (so `@studio/shared` compiles before `server` and `web`), and verify zero regressions.

---

## Mode 4 · Battle-Tested Pitfalls (Avoid These Common Errors)

Read `references/troubleshooting.md` before debugging or deploying to a remote VPS. Keep these six rules top of mind:

1. **Always-On VPS Daemon**: Never leave a remote VPS running only inside an interactive SSH shell (`npm start`); install the `systemd` service or Docker Compose (`restart: unless-stopped`).
2. **Mobile OAuth & HTTPS**: Set `PUBLIC_BASE_URL` to the user's real HTTPS URL (Tailscale Serve / Cloudflare Tunnel) and **restart the server** so mobile Renoise OAuth callbacks, `run_node` approval links, and push deep links never point to `127.0.0.1`.
3. **Reverse Proxy SSE & Cookies**: Custom proxies (Nginx/Caddy) must pass `X-Forwarded-Proto: https`, preserve `Set-Cookie` (for the `fsc_auth` HttpOnly cookie), and disable buffering on `/api/` (`proxy_buffering off;`) so SSE sync and authenticated `<video>` playback work smoothly.
4. **Renoise Upstream Limits & `composite_character_prop`**: Never pass `limit > 20` to `list_renoise_subjects` (enforced strictly `1..20`); keep task labels `<= 48` chars; to append photos to an existing Renoise subject via `composite_character_prop`, pass `renoiseSubjectAction: "append_photos"` and `renoiseSubjectRef` (do **not** pass `action: "update"` — the server translates that internally for upstream Renoise MCP, and unknown MCP arguments are rejected with `VALIDATION_ERROR`).
5. **Host File Import & External URL Guardrails**: Local host paths outside `DATA_DIR` return `403` unless allowlisted via `ALLOWED_IMPORT_ROOTS` in `.env`; `sourceUrl` only allows public `http://` / `https://` URLs (non-HTTP schemes and private/loopback/metadata IPs are blocked for SSRF protection).
6. **Build Order & Thin `stdioProxy`**: Always run `npm run build` from root before launching `server/dist/mcp/stdioProxy.js`, and ensure the main HTTP server is already running (never mutate `data/` JSON files directly on disk).
