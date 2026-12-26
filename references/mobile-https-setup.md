# 80% Mobile PWA Access — Safe HTTPS Setup

Free Studio Canvas is built for **80% mobile control & 20% desktop precision**.
Installing it as a full-screen Mobile PWA (including Android Share Target for sending reference video links straight into Replication / Idea Drafts) requires **HTTPS**.

Never expose an unauthenticated server directly to the public internet — and **always set a strong `STUDIO_AUTH_TOKEN` in `.env`** (`openssl rand -hex 24`) regardless of which HTTPS method you choose.

---

## Option A · Tailscale Serve (Recommended — Private Zero-Exposure HTTPS)

Only devices signed into your own Tailscale account (your phone + your always-on computer/VPS) can reach your studio. Zero public ports opened.

1. **Prerequisite**: Create a free Tailscale account (`https://tailscale.com`), install Tailscale on both your always-on VPS/PC and your phone, and sign into the **same account** on both devices.
2. In `.env`, verify you have a strong non-empty `STUDIO_AUTH_TOKEN` and keep `BIND_HOST=127.0.0.1` and `PORT=41730`.
3. Enable Tailscale Serve HTTPS mapping on your host:
   ```bash
   tailscale serve --bg --https=41730 http://127.0.0.1:41730
   ```
4. Check your private HTTPS URL with `tailscale serve status` (e.g., `https://your-host.tailXXXX.ts.net:41730`).
5. Put that exact HTTPS URL into `PUBLIC_BASE_URL` in `.env`, then **restart Free Studio Canvas** (`sudo systemctl restart free-studio-canvas` or `docker compose restart`) so mobile push deep links, `run_node` approval links, and Renoise OAuth callbacks use your HTTPS URL instead of `127.0.0.1`.
6. Open your Tailscale HTTPS URL on your phone and unlock once with your `STUDIO_AUTH_TOKEN` from `.env`:
   - **Android (Chrome)**: menu → **Install App** (enables standalone full-screen + Android Share menu).
   - **iOS (Safari)**: Share button → **Add to Home Screen**.

---

## Option B · Cloudflare Tunnel (No VPN App Needed on Phone)

1. Set a strong `STUDIO_AUTH_TOKEN` in `.env` (`openssl rand -hex 24`) — **mandatory** whenever reachable from the public internet.
2. Keep `BIND_HOST=127.0.0.1` in `.env`.
3. Create a Cloudflare Tunnel (`cloudflared`) pointing `https://studio.yourdomain.com` → `http://127.0.0.1:41730`.
4. Set `PUBLIC_BASE_URL=https://studio.yourdomain.com` in `.env` and **restart the server** (required for mobile push deep links, `run_node` approval links, and mobile Renoise OAuth callbacks).
5. Open `https://studio.yourdomain.com` on your phone and paste your `STUDIO_AUTH_TOKEN` into the lock screen once:
   - The lock screen calls `POST /api/auth/session` to set the `fsc_auth` **HttpOnly Cookie** (used automatically by SSE, `<video>`, and `<img>` without putting tokens in URLs) and saves your token in browser storage (`localStorage`) for API `Authorization: Bearer` headers.
   - *(Tip: if you create a private one-tap mobile bookmark, use `#token=YOUR_STUDIO_TOKEN` in the URL fragment — fragments are stripped immediately on load and never sent to servers or proxy access logs.)*
6. Install the page as a PWA on Android Chrome or iOS Safari.

> **Using Nginx / Caddy instead?** Ensure your reverse proxy passes `X-Forwarded-Proto: https`, overwrites `X-Forwarded-Host` with the public host, preserves `Set-Cookie`, and disables response buffering (`proxy_buffering off;`) on `/api/` so SSE real-time sync and authenticated `<video>` streaming never stall. Same-host proxies arriving over loopback are trusted automatically; if your proxy sits on a non-loopback host/bridge (e.g. Docker bridge or separate VM) **and rewrites `Host` to a loopback address**, also set `TRUST_PROXY=true` in `.env` so `X-Forwarded-Host` is accepted instead of returning `403 FORBIDDEN_ORIGIN`. See [troubleshooting.md](./troubleshooting.md) for the non-root `systemd` always-on daemon template.
