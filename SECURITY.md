# Security Policy

## Supported Versions

Free Studio Canvas is an open-source, self-hosted tool maintained on a best-effort basis. Security fixes are applied to the latest `main` branch and released as incremental tags.

## Reporting a Vulnerability

**Please do NOT open a public GitHub Issue for security vulnerabilities.**

If you discover a security issue (such as authentication bypass, CORS/CSRF issue, path traversal, SSRF, OAuth redirect abuse, or secret exposure):
- Use GitHub's **Private Vulnerability Reporting** under this repository's **Security → Advisories → Report a vulnerability** tab:
  `https://github.com/Szrind/free-studio-canvas/security/advisories/new`
- Please include minimal reproduction steps and **never include real API keys, tokens, or private host addresses**.

## Built-In Self-Hosting Security Checklist

Because Free Studio Canvas orchestrates paid third-party AI APIs and local FFmpeg / `yt-dlp` execution, Free Studio Canvas ships with the following built-in protections and recommended practices:

- **Always set a strong `STUDIO_AUTH_TOKEN`** (`openssl rand -hex 24`), even on localhost. Non-localhost binds without `STUDIO_AUTH_TOKEN` are automatically blocked at startup (`[SECURITY BLOCK] Refusing to bind ... without STUDIO_AUTH_TOKEN.`) unless explicitly overridden with `ALLOW_UNAUTH_REMOTE=true`.
- **Strict CORS, Cross-Origin & DNS-Rebinding Guard**: External browser origins are rejected with `403 FORBIDDEN_ORIGIN` (no wildcard/reflected `Access-Control-Allow-Origin`) unless explicitly allowlisted via `ALLOWED_ORIGINS`. In unauthenticated localhost mode, `Host` headers are additionally validated (`403 FORBIDDEN_HOST`) to defend `GET /api/*` against DNS rebinding.
- **No `?token=` Query Auth on APIs**: Backend `/api/*` and `/mcp` endpoints only accept `Authorization: Bearer` or the `fsc_auth` `HttpOnly; SameSite=Lax` cookie (`POST /api/auth/session`) so tokens never leak into proxy access logs or Referer headers.
- **SSRF & Path Import Sandboxing**: External `sourceUrl` inputs only permit public `http://` / `https://` URLs (validating initial URL, every HTTP 3xx redirect hop, and `yt-dlp` extracted stream URLs against loopback/private/link-local/NAT64/metadata IPs), and local host imports are restricted to `DATA_DIR` and `ALLOWED_IMPORT_ROOTS`. On cloud VPS hosts handling untrusted URLs, we additionally recommend enabling IMDSv2 (`hop-limit=1`) or egress firewall rules around `yt-dlp`.
- **Keep `BIND_HOST=127.0.0.1` by default** and access remotely over **Tailscale Serve** (private tailnet HTTPS) or **Cloudflare Tunnel / Caddy HTTPS**.
- **Set hard monthly spending limits** directly on your LLM and media API provider dashboards (Venice AI, OpenAI, OpenRouter, Renoise, etc.), and **keep `requireApprovalForPaidRuns: true`** so AI Agents calling `run_node` over MCP pause in the Approval Queue before spending credits.
- **Protect `.env` and `.renoise-oauth.json`** with `chmod 600` and never commit them or your `data/` folder to Git. Run `npm run audit:public` before publishing any fork.
