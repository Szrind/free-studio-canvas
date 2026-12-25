# Battle-Tested Troubleshooting & Always-On VPS Playbook

Real-world pitfalls encountered during production filmmaking with Free Studio Canvas, and the exact fixes for your AI Agent to apply.

---

## 1. Keep Free Studio Canvas Running After Closing SSH (`systemd` Daemon)

Running `npm start` inside an interactive SSH session stops the studio the moment SSH disconnects. On any always-on Linux VPS, install a lightweight `systemd` service (~60 MB RAM):

```ini
# /etc/systemd/system/free-studio-canvas.service
[Unit]
Description=Free Studio Canvas (Self-Hosted AI Filmmaking Studio)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/free-studio-canvas
EnvironmentFile=/opt/free-studio-canvas/.env
ExecStart=/usr/bin/node /opt/free-studio-canvas/server/dist/index.js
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

## 2. Docker `[SECURITY BLOCK]` Restart Loop & Duplicate `.env` Keys

- **Symptom**: Container restarts infinitely with `[SECURITY BLOCK] Refusing to bind 0.0.0.0 without STUDIO_AUTH_TOKEN`.
- **Why**: Inside Docker, `BIND_HOST=0.0.0.0` is required for container port mapping, so `STUDIO_AUTH_TOKEN` is mandatory.
- **Avoid duplicate blank lines in `.env`**: `.env.example` contains an empty `STUDIO_AUTH_TOKEN=` line. Strip the empty line before appending your generated token:
  ```bash
  grep -v '^STUDIO_AUTH_TOKEN=' .env.example > .env
  printf 'STUDIO_AUTH_TOKEN=%s\n' "$(openssl rand -hex 24)" >> .env
  chmod 600 .env
  docker compose up -d --build
  ```

---

## 3. Mobile HTTPS, PWA Install, Reverse Proxy SSE & Auth Cookies

- **PWA "Install App" button missing on phone**: Chrome (Android) and Safari (iOS) strictly require **valid HTTPS**. Plain `http://<ip>:41730` hides PWA install and Android Share Target. Use Tailscale Serve or Cloudflare Tunnel (`references/mobile-https-setup.md`).
- **Renoise OAuth redirects to `127.0.0.1` on phone**: Set `PUBLIC_BASE_URL` in `.env` to your actual HTTPS studio URL (e.g., `https://studio.yourdomain.com` or your Tailscale Serve HTTPS URL) and restart the server before clicking **Connect Renoise**.
- **Canvas SSE freezes or `<video>` / `<img>` returns `401` behind Nginx / Caddy**:
  - Pass `X-Forwarded-Proto $scheme` (so the `fsc_auth` HttpOnly cookie gets the `Secure` attribute cleanly over HTTPS).
  - Disable proxy buffering on `/api/` so SSE real-time events stream immediately (`proxy_buffering off;` and `proxy_read_timeout 3600s;` in Nginx).
  - Never strip `Set-Cookie` headers on `/api/` responses.

---

## 4. Upstream Renoise MCP & Media Tool Guardrails

- **`search_subjects` validation error (`limit: Too big: expected number to be <=20`)**:
  - Renoise's upstream MCP enforces **`limit <= 20`**. Free Studio Canvas clamps this automatically; if you ever customize or call `list_renoise_subjects`, never pass `limit > 20`.
- **Renoise `create_subjects` / `create_tasks` limits**:
  - Appending reference photos to an existing subject requires `action: "update"`.
  - Task `label` strings must be `<= 48` characters.
- **`403` when importing local host videos/assets**:
  - For security, `import_asset` and local-path video replication only allow paths inside `DATA_DIR` or directories explicitly listed in `ALLOWED_IMPORT_ROOTS` in `.env`.
- **`ffmpeg` / `yt-dlp` issues on bare-metal**:
  - Video replication, contact sheets, and zero-cost MP4 episode assembly require `ffmpeg` + `ffprobe` on `PATH` (or `FFMPEG_PATH`/`FFPROBE_PATH` in `.env`).
  - If URL downloads fail on YouTube/Bilibili/Douyin, update `yt-dlp` (`yt-dlp -U` or rebuild Docker image).

---

## 5. Build Order, `stdioProxy` & Windows Native Notes

- **Always build from repository root (`npm run build`)**:
  - Workspaces must build in order: `@studio/shared` → `@studio/server` → `@studio/web`. Building `server` alone before `shared` causes missing type errors.
- **`stdioProxy` returns `DAEMON_UNREACHABLE`**:
  - `server/dist/mcp/stdioProxy.js` is a thin HTTP proxy — it **does not start the main server**. Make sure `npm start` (or `systemd` / Docker) is running on `127.0.0.1:41730` and `npm run build` has generated `server/dist/`.
- **Never edit `data/` JSON files directly on disk**:
  - Always mutate projects, canvases, and storyboards through the 26 MCP tools or REST API so optimistic locking (`expectedRevision`) and live SSE sync never desynchronize.
- **Native Windows (PowerShell without Git Bash/WSL)**:
  - Skip `bash scripts/install.sh` and run directly:
    ```powershell
    Copy-Item .env.example .env
    # Edit .env to add a random STUDIO_AUTH_TOKEN (optional on localhost, required for remote access)
    npm install
    npm run build
    npm start
    ```
