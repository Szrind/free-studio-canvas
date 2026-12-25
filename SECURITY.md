# Security Policy

## Supported Versions

Free Studio Canvas is an open-source, self-hosted tool maintained on a best-effort basis. Security fixes are applied to the latest `main` branch.

## Reporting a Vulnerability

**Please do NOT open a public GitHub Issue for security vulnerabilities.**

If you discover a security issue (such as authentication bypass, path traversal, OAuth redirect abuse, or secret exposure):
1. Use GitHub's **Private Vulnerability Reporting** feature under the repository's **Security → Advisories → Report a vulnerability** tab (if enabled), OR
2. Contact the maintainer privately with minimal reproduction details and **never include real API keys, tokens, or private host addresses**.

## Built-In Self-Hosting Security Checklist

Because Free Studio Canvas orchestrates paid third-party AI APIs and local FFmpeg / `yt-dlp` execution, please enforce these guardrails on your own deployment:

- **Keep `BIND_HOST=127.0.0.1` by default** and access remotely over **Tailscale Serve** (private tailnet HTTPS) or **Cloudflare Tunnel / Caddy HTTPS**.
- **Always set a strong `STUDIO_AUTH_TOKEN`** (`openssl rand -hex 24`) whenever exposing the studio beyond localhost. (The server refuses to start on non-localhost bindings if `STUDIO_AUTH_TOKEN` is empty unless explicitly overridden with `ALLOW_UNAUTH_REMOTE=true`.)
- **Set hard monthly spending limits** directly on your LLM and media API provider dashboards (Venice AI, OpenAI, OpenRouter, Renoise, etc.).
- **Keep `requireApprovalForPaidRuns: true`** so external AI Agents calling `run_node` over MCP always pause in the mobile Approval Queue before spending credits.
- **Protect `.env` and `.renoise-oauth.json`** with `chmod 600` and never commit them or your `data/` folder to Git. Run `npm run audit:public` before publishing any fork.
