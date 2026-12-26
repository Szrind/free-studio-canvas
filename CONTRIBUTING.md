# Contributing to Free Studio Canvas

Thank you for checking out **Free Studio Canvas**!

## Project Philosophy (Read First)

Free Studio Canvas is built by an independent filmmaker collaborating with AI agents and shared freely under **Apache-2.0**.

- **Forks are warmly encouraged**: Feel free to fork the repository and have your own AI Agent customize workflows, UI copy, or media providers to match your studio.
- **Agent-First troubleshooting**: Before opening a bug report, please pass the error output and `SKILL.md` to your own AI Agent first.
- **No unsolicited giant refactors**: To keep the codebase lean (~60 MB RAM, zero database, zero native Node addons), please open a short Feature / Provider Request before submitting large architectural PRs.

## Pull Request Checklist

Every PR must pass our automated GitHub Actions CI before review:

1. **Zero secrets & zero private paths**:
   ```bash
   npm run audit:public
   ```
2. **Clean TypeScript & Vite production build**:
   ```bash
   npm run build
   ```
3. **All 19 zero-cost E2E smoke tests and 26-tool HTTP + stdio MCP contract checks pass**:
   ```bash
   PROVIDER_MODE=mock IDEA_AGENT_MODE=mock npm run smoke-test
   PROVIDER_MODE=mock IDEA_AGENT_MODE=mock npm run test:mcp-contract
   ```
4. **Respect core architectural guardrails**:
   - Never add native C++ Node addons (keep pure JS/TS + external `ffmpeg`/`yt-dlp`).
   - Never bypass optimistic locking (`expectedRevision`) or human-in-the-loop cost approval gates.
   - Never silently rewrite finalized user prompts.
   - Keep `server/src/mcp/tools.ts` on the low-level MCP `Server` API (avoid high-level Zod type-inference OOM during `tsc`).

## Adding a Custom Media Provider

Want to add **Fal.ai, Replicate, Kling, Runway, Google Veo, or local ComfyUI**? See [`references/custom-provider-guide.md`](./references/custom-provider-guide.md) for the clean `MediaProvider` blueprint.
