# Extending Free Studio Canvas with Any Custom Image / Video Provider

Because Free Studio Canvas keeps model presets in pure JSON (`config/presets.json`) and isolates providers behind a clean `MediaProvider` interface (`server/src/providers/types.ts`), your AI Agent can add **Fal.ai, Replicate, Kling, Runway, Google Veo, or local ComfyUI** in minutes.

## Step-by-Step Blueprint (Hand This to Your AI Agent)

1. **Inspect the contract**: Read `server/src/providers/types.ts` (`MediaProvider`, `ResolvedExecutionContext`, `QuoteResult`, `ProviderExecutionResult`).
2. **Add your provider key**:
   - Add the new provider ID to `ProviderIdSchema` in `packages/shared/src/canvas.ts`.
   - Read any API key / base URL from `.env` inside `server/src/config.ts` and document it in `.env.example`.
3. **Create the adapter**:
   - Create `server/src/providers/<yourProvider>Provider.ts` implementing `MediaProvider`:
     - `quote(ctx)`: return estimated USD or credits (never charge credits during `quote`!).
     - `execute(ctx, callbacks)`:
       - When `config.providerMode === "mock"`, generate a zero-cost FFmpeg test image/video to `ctx.outputDir`.
       - When `live`, submit the job, report progress via `callbacks.onProgress?.(pct, label)`, download the finished file to `ctx.outputDir`, and return `{ outputPath, mediaType, providerJobId, durationSec, resolution, actualCostUsd }`.
4. **Register in `JobRunner`**:
   - Instantiate and register your adapter inside `server/src/core/jobRunner.ts`.
5. **Add model presets**:
   - Add entries to `config/presets.json` with `provider`, `modelId`, `displayName`, `mediaType`, `params`, and `pricing`.
6. **Verify with zero spend**:
   ```bash
   npm run build
   npm run smoke-test
   ```
