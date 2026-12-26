# Battle-Tested Troubleshooting & Always-On VPS Playbook

Real-world pitfalls encountered during production filmmaking with Free Studio Canvas, and the exact fixes for your AI Agent to apply.

---

## 1. Keep Free Studio Canvas Running After Closing SSH (`systemd` Daemon)

Running `npm start` inside an interactive SSH session stops the studio the moment SSH disconnects. On any always-on Linux VPS, install a lightweight `systemd` service (~60 MB RAM) under a **dedicated non-root user**.

First find your Node (>= 22.12.0) binary path and repository directory:
```bash
command -v node
pwd
```

Create `/etc/systemd/system/free-studio-canvas.service` replacing `<YOUR_LINUX_USER>`, `<REPO_PATH>`, and `<NODE_BIN_PATH>` with your real values:

```ini
# /etc/systemd/system/free-studio-canvas.service
[Unit]
Description=Free Studio Canvas (Self-Hosted AI Filmmaking Studio)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=<YOUR_LINUX_USER>
WorkingDirectory=<REPO_PATH>
EnvironmentFile=<REPO_PATH>/.env
ExecStart=<NODE_BIN_PATH> <REPO_PATH>/server/dist/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

Enable and verify:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now free-studio-canvas
sudo systemctl status free-studio-canvas --no-pager
curl -fsS http://127.0.0.1:41730/api/health
```
*(If using Docker Compose instead, `restart: unless-stopped` already keeps the container running across SSH disconnects and reboots.)*

---

## 2. Docker `[SECURITY BLOCK]` Restart Loop, Duplicate `.env` Keys & Non-Root `./data` Permissions

- **Symptom**: Container restarts with `[SECURITY BLOCK] Refusing to bind 0.0.0.0 without STUDIO_AUTH_TOKEN.`
- **Why**: Inside Docker, `BIND_HOST=0.0.0.0` is required for container port mapping, so `STUDIO_AUTH_TOKEN` is mandatory.
- **Avoid duplicate blank lines in `.env` & prepare `./data` for non-root `USER node` (uid 1000)**:
  ```bash
  git clone https://github.com/Szrind/free-studio-canvas.git
  cd free-studio-canvas
  grep -v '^STUDIO_AUTH_TOKEN=' .env.example > .env
  printf 'STUDIO_AUTH_TOKEN=%s\n' "$(openssl rand -hex 24)" >> .env
  chmod 600 .env
  mkdir -p data && sudo chown -R 1000:1000 data
  docker compose up -d --build
  ```
- **Symptom (`EACCES: permission denied` writing to `/data`)**: The Docker image runs as non-root `node` (`1000:1000`). On Linux hosts where `./data` was created by `root`, run `sudo chown -R 1000:1000 ./data` and restart with `docker compose restart`.

---

## 3. Mobile HTTPS, PWA Install, Reverse Proxy SSE & Auth Cookies

- **PWA "Install App" button missing on phone**: Chrome (Android) and Safari (iOS) strictly require **valid HTTPS**. Plain `http://<ip>:41730` hides PWA install and Android Share Target. Use Tailscale Serve or Cloudflare Tunnel ([mobile-https-setup.md](./mobile-https-setup.md)).
- **Renoise OAuth or `run_node` approval link points to `127.0.0.1` on phone**: Set `PUBLIC_BASE_URL` in `.env` to your actual HTTPS studio URL (e.g., `https://studio.yourdomain.com` or your Tailscale Serve HTTPS URL) and **restart the server** before clicking **Connect Renoise**.
- **Canvas SSE freezes or `<video>` / `<img>` returns `401` behind Nginx / Caddy**:
  - Pass `X-Forwarded-Proto $scheme` (so the `fsc_auth` HttpOnly cookie gets the `Secure` attribute cleanly over HTTPS).
  - Have your proxy set `X-Forwarded-Host` to the public host. Same-host proxies (Tailscale Serve / local Caddy arriving over loopback) are trusted automatically; if a non-loopback proxy (Docker bridge or separate VM) **rewrites `Host` to a loopback address**, also set `TRUST_PROXY=true` in `.env` so browser requests carrying `Origin` are not blocked with `403 FORBIDDEN_ORIGIN`.
  - Disable proxy buffering on `/api/` so SSE real-time events stream immediately (`proxy_buffering off;` and `proxy_read_timeout 3600s;` in Nginx).
  - Never strip `Set-Cookie` headers on `/api/` responses.
- **API rejects `?token=` in query strings (`401`)**:
  - For security (preventing tokens from leaking into browser history, Referer headers, or reverse-proxy access logs), backend `/api/*` and `/mcp` endpoints do **not** accept `?token=` query parameters. Use `Authorization: Bearer <STUDIO_AUTH_TOKEN>` (for MCP/API) or unlock via the Web UI lock screen (which calls `POST /api/auth/session` to set the `fsc_auth` HttpOnly cookie). For one-tap mobile browser entry, put `#token=<STUDIO_AUTH_TOKEN>` in the URL fragment — fragments are never sent to servers.

---

## 4. Upstream Renoise MCP & Media Tool Guardrails

- **`list_renoise_subjects` validation error (`limit` must be `<= 20`)**:
  - Renoise's upstream MCP enforces **`limit <= 20`**, and Free Studio Canvas enforces `1..20` strictly. Never pass `limit > 20`.
- **Appending reference photos to an existing Renoise subject (`composite_character_prop`)**:
  - Pass `renoiseSubjectAction: "append_photos"` and `renoiseSubjectRef: "<subject-ref>"` to `composite_character_prop`.
  - Do **not** pass `action: "update"` directly to the MCP tool — Free Studio Canvas translates `append_photos` to upstream Renoise's internal `action: "update"` automatically, and unrecognized MCP parameters are strictly rejected with `VALIDATION_ERROR`.
  - Task `label` strings sent to upstream Renoise are automatically clamped to `<= 48` characters.
- **`403` when importing local host videos/assets**:
  - For security, `import_asset` and local-path video replication only allow paths inside `DATA_DIR` or directories explicitly listed in `ALLOWED_IMPORT_ROOTS` in `.env`.
- **`400` when passing a `sourceUrl` to `analyze_reference_video`**:
  - For SSRF protection, `sourceUrl` only permits public `http://` and `https://` URLs. Non-HTTP schemes (`file://`, `ftp://`) and loopback / private / link-local / metadata IP addresses are blocked automatically.
- **`ffmpeg` / `yt-dlp` issues on bare-metal**:
  - Video replication, contact sheets, and zero-cost MP4 episode assembly require `ffmpeg` + `ffprobe` on `PATH` (or explicit `FFMPEG_PATH`/`FFPROBE_PATH` in `.env`).
  - If URL downloads fail on YouTube/Bilibili/Douyin, update `yt-dlp` (`yt-dlp -U` or rebuild Docker image with a newer `YTDLP_VERSION` + `YTDLP_SHA256`).

---

## 5. Build Order, `stdioProxy` & Windows Native Notes

- **Always build from repository root (`npm run build`)**:
  - Workspaces must build in order: `@studio/shared` → `@studio/server` → `@studio/web`. Building `server` alone before `shared` causes missing type errors.
- **`stdioProxy` returns `DAEMON_UNREACHABLE`**:
  - `server/dist/mcp/stdioProxy.js` is a thin Streamable HTTP MCP bridge to `${STUDIO_BASE_URL}/mcp` — it **does not start the main server**. Make sure `npm start` (or `systemd` / Docker) is already running and `npm run build` has generated `server/dist/`.
- **Never edit `data/` JSON files directly on disk**:
  - Always mutate projects, canvases, and storyboards through the 26 MCP tools or REST API so optimistic locking (`expectedRevision`) and live SSE sync never desynchronize.
- **Native Windows (PowerShell without Git Bash/WSL — requires Node >= 22.12.0)**:
  - Skip `bash scripts/install.sh` and generate a strong `STUDIO_AUTH_TOKEN` right away (recommended even on localhost):
    ```powershell
    git clone https://github.com/Szrind/free-studio-canvas.git
    cd free-studio-canvas
    Copy-Item .env.example .env
    node -e "const fs=require('fs'),c=require('crypto');const t=c.randomBytes(24).toString('hex');fs.writeFileSync('.env',fs.readFileSync('.env','utf8').replace(/^STUDIO_AUTH_TOKEN=\r?$/m,'STUDIO_AUTH_TOKEN='+t));console.log('Generated STUDIO_AUTH_TOKEN in .env');"
    npm ci
    npm run build
    npm start
    ```
  - Then open `.env` in Notepad, copy the value after `STUDIO_AUTH_TOKEN=`, and unlock `http://127.0.0.1:41730`.
