import { z } from "zod";

export const FilmLookCategorySchema = z.enum([
  "eastern_dark",
  "cinema_master",
  "anime_2d",
  "stylized_3d",
  "custom",
]);
export type FilmLookCategory = z.infer<typeof FilmLookCategorySchema>;

export const FilmLookMediumTypeSchema = z.enum(["live_action", "anime_2d", "stylized_3d"]);
export type FilmLookMediumType = z.infer<typeof FilmLookMediumTypeSchema>;

export const CameraStyleCategorySchema = z.enum([
  "push_pull",
  "pan_crane",
  "angle",
  "framing",
  "tracking",
  "optical",
]);
export type CameraStyleCategory = z.infer<typeof CameraStyleCategorySchema>;

export const CameraMotionTypeSchema = z.enum([
  "slow_dolly_in",
  "slow_dolly_out",
  "crash_zoom_in",
  "whip_pan_cut",
  "dolly_zoom",
  "lateral_truck_track",
  "reveal_pan_horizontal",
  "foreground_wipe_reveal",
  "crane_jib_rise",
  "pedestal_descend",
  "low_angle_tilt_up",
  "high_angle_dread",
  "overhead_godseye",
  "dutch_tilt_unease",
  "low_sweeping_ground",
  "static_locked_breathing",
  "profile_60_staging",
  "dirty_ots_dialogue",
  "frame_within_frame",
  "eye_level_symmetry",
  "handheld_track",
  "over_shoulder_follow",
  "orbit_180",
  "orbit_360_climax",
  "snorricam_rig",
  "fpv_pov_immersion",
  "rack_focus",
  "macro_ecu_detail",
  "shallow_bokeh_isolation",
  "bullet_time_slowmo",
  "dynamic_light_sweep",
  "match_cut_bridge",
]);
export type CameraMotionType = z.infer<typeof CameraMotionTypeSchema>;

export const FilmLookColorPaletteSchema = z.object({
  primary65: z.string(),
  secondary25: z.string(),
  baseAccent10: z.string(),
  hexSwatches: z.array(z.string()).min(1).max(4).default(["#17171B", "#2E2E34", "#E2BE5B"]),
});

export const FilmLookPresetSchema = z.object({
  id: z.string().min(1),
  category: FilmLookCategorySchema.default("eastern_dark"),
  mediumType: FilmLookMediumTypeSchema.default("live_action"),
  name: z.string().min(1),
  enName: z.string().default(""),
  subtitle: z.string().default(""),
  subtitleEn: z.string().optional(),
  previewUrl: z.string().default(""),
  filmStock: z.string().default("Kodak Vision3 500T"),
  filmStockEn: z.string().optional(),
  lightingDirection: z.string().default(""),
  lightingDirectionEn: z.string().optional(),
  colorPalette: FilmLookColorPaletteSchema,
  colorPaletteEn: z
    .object({
      primary65: z.string(),
      secondary25: z.string(),
      baseAccent10: z.string(),
    })
    .optional(),
  textureRules: z.string().default(""),
  textureRulesEn: z.string().optional(),
  audioHint: z.string().default(""),
  audioHintEn: z.string().optional(),
  directorPromptBlock: z.string().default(""),
  directorPromptBlockEn: z.string().optional(),
  avoidRules: z.string().default(""),
  avoidRulesEn: z.string().optional(),
  recommendedEngines: z.array(z.string()).default(["happywan"]),
  isCustom: z.boolean().default(false),
  createdAt: z.string().optional(),
});
export type FilmLookPreset = z.infer<typeof FilmLookPresetSchema>;

export const CameraStylePresetSchema = z.object({
  id: z.string().min(1),
  category: CameraStyleCategorySchema.default("push_pull"),
  motionType: CameraMotionTypeSchema,
  name: z.string().min(1),
  enName: z.string().default(""),
  focalLengthHint: z.string().default("35mm"),
  shotSizeHint: z.string().default(""),
  shotSizeHintEn: z.string().optional(),
  feelingEffect: z.string().default(""),
  feelingEffectEn: z.string().optional(),
  whenToUse: z.string().default(""),
  whenToUseEn: z.string().optional(),
  summary: z.string().default(""),
  summaryEn: z.string().optional(),
  physicalMovePrompt: z.string().default(""),
  enMovePrompt: z.string().default(""),
  blockingTip: z.string().default(""),
  blockingTipEn: z.string().optional(),
  moodTags: z.array(z.string()).default([]),
  moodTagsEn: z.array(z.string()).optional(),
  recommendedEngines: z.array(z.string()).default(["happywan"]),
});
export type CameraStylePreset = z.infer<typeof CameraStylePresetSchema>;

export const StyleLibraryFileSchema = z.object({
  schemaVersion: z.string().default("1.0.0"),
  updatedAt: z.string(),
  filmLooks: z.array(FilmLookPresetSchema).default([]),
  cameraStyles: z.array(CameraStylePresetSchema).default([]),
});
export type StyleLibraryFile = z.infer<typeof StyleLibraryFileSchema>;

export const ActiveStyleProfileSchema = z.object({
  filmLookId: z.string().nullable().default(null),
  cameraStyleIds: z.array(z.string()).max(5).default([]),
  customDirectorNote: z.string().max(800).default(""),
  updatedAt: z.string().optional(),
});
export type ActiveStyleProfile = z.infer<typeof ActiveStyleProfileSchema>;

/**
 * 專供局部更新（PUT/PATCH）使用之風格補丁 Schema（不含 .default()，避免 Zod 4 partial 補齊缺省欄位覆寫既有設定）
 */
export const ActiveStyleProfilePatchSchema = z.object({
  filmLookId: z.string().nullable().optional(),
  cameraStyleIds: z.array(z.string()).max(5).optional(),
  customDirectorNote: z.string().max(800).optional(),
  updatedAt: z.string().optional(),
});
export type ActiveStyleProfilePatch = z.infer<typeof ActiveStyleProfilePatchSchema>;

export interface ResolvedProjectStyleContext {
  profile: ActiveStyleProfile;
  activeFilmLook: FilmLookPreset | null;
  activeCameraStyles: CameraStylePreset[];
  customFilmLooks: FilmLookPreset[];
}
