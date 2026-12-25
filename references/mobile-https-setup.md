# 80% Mobile PWA Access — Safe HTTPS Setup

Free Studio Canvas is built for **80% mobile control & 20% desktop precision**.
Installing it as a full-screen Mobile PWA (including Android Share Target for sending reference video links straight into Replication / Idea Drafts) requires **HTTPS**.

Never expose an unauthenticated server directly to the public internet. Pick one of the two zero-port-forwarding options below:

---

## Option A · Tailscale Serve (Recommended — Private Zero-Exposure HTTPS)

Only devices signed into your own Tailscale account (your phone + your computer) can reach your studio. Zero public ports opened.

1. Install Tailscale on your VPS/PC and your phone (`https://tailscale.com`).
2. Keep `BIND_HOST=127.0.0.1` and `PORT=41730` in `.env`.
3. Enable Tailscale Serve HTTPS mapping on your host:
   ```bash
   tailscale serve --bg --https=41730 http://127.0.0.1:41730
   ```
4. Check your private HTTPS URL with `tailscale serve status` (e.g., `https://your-host.tailXXXX.ts.net:41730`).
5. Put that URL into `PUBLIC_BASE_URL` in `.env` so mobile Telegram/Webhook deep links open directly on your phone.
6. On **Android (Chrome)**: open the URL → menu → **Install App** (enables standalone full-screen + Android Share menu).
   On **iOS (Safari)**: open the URL → Share → **Add to Home Screen**.

---

## Option B · Cloudflare Tunnel (No VPN Needed on Phone)

1. Set a strong `STUDIO_AUTH_TOKEN` in `.env` (`openssl rand -hex 24`) — **mandatory** when reachable from the public internet.
2. Keep `BIND_HOST=127.0.0.1` in `.env`.
3. Create a Cloudflare Tunnel (`cloudflared`) pointing `https://studio.yourdomain.com` → `http://127.0.0.1:41730`.
4. Set `PUBLIC_BASE_URL=https://studio.yourdomain.com` in `.env` and restart the server (required for mobile push deep links and mobile Renoise OAuth callbacks).
5. Open `https://studio.yourdomain.com` on your phone, enter your `STUDIO_AUTH_TOKEN` once on the lock screen (stored securely via HttpOnly cookie + localStorage), and install as a PWA.

> **Using Nginx / Caddy instead?** Ensure your reverse proxy passes `X-Forwarded-Proto: https`, preserves `Set-Cookie`, and disables response buffering (`proxy_buffering off;`) on `/api/` so SSE real-time sync and authenticated `<video>` streaming never stall. See `references/troubleshooting.md` for the `systemd` always-on daemon template.
