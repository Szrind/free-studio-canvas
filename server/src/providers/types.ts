import type { Preset, QuoteResult } from "@studio/shared";

export interface ResolvedMediaRef {
  sourceNodeId: string;
  role: "first_frame" | "last_frame" | "reference_image" | "reference_video" | "reference_audio";
  filePath?: string;
  mediaType?: string;
  /** 已綁定之 Renoise 參考 ID（如 material:100001 或 task:900001），可直接免重傳引用 */
  renoiseRef?: string;
}

export interface ResolvedExecutionContext {
  projectId: string;
  nodeId: string;
  nodeType: "image_gen" | "video_gen";
  preset: Preset;
  prompt: string;
  params: Record<string, unknown>;
  firstFramePath?: string;
  endFramePath?: string;
  refImagePaths: string[];
  refVideoPaths: string[];
  refAudioPaths: string[];
  resolvedRefs?: ResolvedMediaRef[];
  outputDir: string;
  takeId: string;
}

export interface ProviderExecutionResult {
  outputPath: string;
  mediaType: "image" | "video" | "audio";
  providerJobId?: string;
  renoiseTaskId?: string;
  renoiseMaterialId?: string;
  durationSec?: number;
  resolution?: string;
  actualCostUsd?: number;
  actualCostCredits?: number;
}

export interface ProviderProgressCallbacks {
  onQueued?: (providerJobId: string) => Promise<void>;
  onProgress?: (progressPct: number, detail?: string) => Promise<void>;
  onDownloading?: () => Promise<void>;
  onCacheRenoiseMaterial?: (nodeId: string, materialRef: string) => Promise<void>;
}

export interface MediaProvider {
  readonly name: string;
  quote(ctx: ResolvedExecutionContext): Promise<QuoteResult>;
  execute(
    ctx: ResolvedExecutionContext,
    callbacks: ProviderProgressCallbacks
  ): Promise<ProviderExecutionResult>;
  pollExisting?(
    providerJobId: string,
    modelId: string,
    outputPath: string,
    callbacks: ProviderProgressCallbacks
  ): Promise<ProviderExecutionResult>;
}
