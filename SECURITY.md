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
- **SSRF & Path Import Sandboxing**: External `sourceUrl` inputs only permit public `http://` / `https://` URLs. Redirect chains are probed hop-by-hop (up to 5 hops) using **pinned-IP connections** (`externalUrlGuard.ts`, `agent: false` + hard deadline) with fail-closed error handling, blocking loopback, RFC1918, CGNAT, link-local, RFC5737/RFC3849 documentation ranges, 6to4/Teredo/SIIT, NAT64, and cloud metadata IPs. `yt-dlp --dump-json` enforces single-item (`--playlist-items 1`) fail-closed metadata parsing and redirect-chain validation on extracted stream/fragment URLs before download. Note that external `yt-dlp` invocations still perform their own DNS lookups after validation; on cloud VPS hosts handling untrusted URLs, pair with IMDSv2 (`hop-limit=1`) and egress firewall / proxy rules. Local host imports are restricted to `DATA_DIR` and `ALLOWED_IMPORT_ROOTS`.
- **Keep `BIND_HOST=127.0.0.1` by default** and access remotely over **Tailscale Serve** (private tailnet HTTPS) or **Cloudflare Tunnel / Caddy HTTPS**. Same-host reverse proxies arriving over loopback are trusted for `X-Forwarded-Host` automatically; if a reverse proxy runs on a non-loopback peer (e.g. a Docker bridge or separate VM) **and rewrites `Host` to a loopback address**, configure it to overwrite `X-Forwarded-Host` / `X-Forwarded-Proto` with the public host and set `TRUST_PROXY=true` in `.env` (a proxy that preserves the original public `Host` header does not require `TRUST_PROXY=true`). Leave `TRUST_PROXY=false` when no trusted proxy is in front.
- **Sanitized Client Errors**: Unexpected `500` and MCP `INTERNAL_ERROR` messages redact local filesystem paths and query tokens and include a `requestId` for server log correlation, while Fastify client `4xx` errors (e.g. malformed JSON `400`) preserve their true HTTP status code.
- **Set hard monthly spending limits** directly on your LLM and media API provider dashboards (Venice AI, OpenAI, OpenRouter, Renoise, etc.), and **keep `requireApprovalForPaidRuns: true`** so AI Agents calling `run_node` over MCP pause in the Approval Queue before spending credits.
- **Protect `.env` and `.renoise-oauth.json`** with `chmod 600` and never commit them or your `data/` folder to Git. Run `npm run audit:public` before publishing any fork.
