# Extending Free Studio Canvas with Any Custom Image / Video Provider

Because Free Studio Canvas keeps model presets in pure JSON (`config/presets.json`) and isolates providers behind a clean `MediaProvider` interface (`server/src/providers/types.ts`), your AI Agent can add **Fal.ai, Replicate, Kling, Runway, Google Veo, or local ComfyUI** in minutes.

## Step-by-Step Blueprint (Hand This to Your AI Agent)

1. **Inspect the contract**:
   - Read `server/src/providers/types.ts` (`MediaProvider`, `ResolvedExecutionContext`, `ProviderProgressCallbacks`, `ProviderExecutionResult`).
   - Read `server/src/providers/veniceProvider.ts` as a concrete reference implementation.

2. **Add your provider ID & environment config**:
   - Add your provider ID to `ProviderIdSchema` in `packages/shared/src/project.ts` (automatically shared by `PresetSchema` in `packages/shared/src/project.ts` and `ImageGenNodeDataSchema` / `VideoGenNodeDataSchema` in `packages/shared/src/canvas.ts`; `"custom"` is already included if you prefer a generic provider key).
   - Read any API key / base URL from `.env` inside `server/src/config.ts` (`AppConfig` + `loadConfig()`) and document the variable names in `.env.example`.

3. **Create the adapter**:
   - Create `server/src/providers/<yourProvider>Provider.ts` implementing `MediaProvider`:
     - Declare `readonly name = "custom"` (or your new provider ID from Step 2) as a class field — `MediaProvider` in `server/src/providers/types.ts` requires `readonly name: string`, and omitting it fails compilation with `TS2420`.
     - Inject `AppConfig` via the constructor (`constructor(private readonly config: AppConfig) {}`) — note that `ResolvedExecutionContext` does **not** carry `config`; read `this.config.providerMode` from your injected `AppConfig`.
     - `quote(ctx)`: return a `QuoteResult` with estimated USD or credits and `pricingSource: "preset_estimate"` (or `"mock"` in mock mode — see `QuoteResult` in `packages/shared/src/job.ts`; never charge credits during `quote`!).
     - `execute(ctx, callbacks)`:
       - When `this.config.providerMode === "mock"`, generate a zero-cost FFmpeg test image/video into `ctx.outputDir`.
       - When `this.config.providerMode === "live"`, submit the job, report progress via `await callbacks.onProgress?.(pct, label)`, save the output file inside `ctx.outputDir`, and return `{ outputPath, mediaType, providerJobId, durationSec, resolution, actualCostUsd }`.

4. **Register in `JobRunner` (and optional live-toggle check)**:
   - Open `server/src/core/jobRunner.ts`, instantiate your adapter with `store.config`, and register it inside `constructor` using the **exact same provider key** as your adapter's `readonly name`, `ProviderIdSchema`, and `config/presets.json`:
     ```ts
     this.providers.set("custom", new CustomProvider(store.config));
     ```
   - **Key consistency rule**: `ProviderIdSchema` (`venice | renoise | mock | custom` in `packages/shared/src/project.ts`), `this.providers.set(<key>, ...)`, `readonly name`, and each preset's `"provider"` field MUST match. If you introduce a dedicated ID such as `"fal"`, add `"fal"` to `ProviderIdSchema` in Step 2 and use `"fal"` in all four places — otherwise preset validation or `jobRunner.ts` rejects it with `VALIDATION_ERROR`.
   - *(Tip: if you use ONLY your custom provider without Venice or Renoise configured, set `PROVIDER_MODE=live` directly in `.env`, or add your provider key check to `POST /api/system/provider-mode` in `server/src/routes/api.ts` so the Web UI live toggle recognizes it.)*

5. **Add model presets to `config/presets.json`**:
   - Every entry must satisfy `PresetSchema` in `packages/shared/src/project.ts`.
   - **Required fields**: `id`, `provider`, `kind` (`"image" | "video" | "audio" | "text"`), `mode`, `modelId`, `displayName`, `endpoint`.
   - **Optional fields**: `enabled`, `maxInputImages`, `maxPayloadMiB`, `defaults`, `supportedResolutions`, `supportedDurations`, `pricing`, `rules`.
   - Example preset:
     ```json
     {
       "id": "custom.example_flux_image",
       "provider": "custom",
       "kind": "image",
       "mode": "text_to_image",
       "modelId": "flux-pro-1.1",
       "displayName": "Custom Flux Pro 1.1 (Text to Image)",
       "endpoint": "/v1/images/generations",
       "enabled": true,
       "maxInputImages": 0,
       "defaults": {
         "aspect_ratio": "21:9",
         "output_format": "png"
       },
       "supportedResolutions": ["1K", "2K"],
       "pricing": {
         "unit": "per_image",
         "estimatedUsd": 0.04
       }
     }
     ```

6. **Verify with zero spend (from repository root)**:
   ```bash
   npm run build
   PROVIDER_MODE=mock IDEA_AGENT_MODE=mock npm run smoke-test
   PROVIDER_MODE=mock IDEA_AGENT_MODE=mock npm run test:mcp-contract
   ```
