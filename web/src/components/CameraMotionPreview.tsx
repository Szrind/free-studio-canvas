import React from "react";
import type { CameraMotionType } from "@studio/shared";
import { trDom } from "../utils/uiLang";

interface CameraMotionPreviewProps {
  motionType: CameraMotionType;
  active?: boolean;
  compact?: boolean;
}

const MOTION_HUD_LABELS: Record<CameraMotionType, { code: string; view: string }> = {
  slow_dolly_in: { code: "DOLLY-IN", view: "TOP-DOWN" },
  slow_dolly_out: { code: "DOLLY-OUT", view: "PULL-BACK" },
  crash_zoom_in: { code: "CRASH ZOOM", view: "SNAP FOV" },
  whip_pan_cut: { code: "WHIP PAN", view: "SNAP CUT" },
  dolly_zoom: { code: "VERTIGO", view: "FOV WARP" },
  lateral_truck_track: { code: "TRUCK RAIL", view: "PARALLAX" },
  reveal_pan_horizontal: { code: "REVEAL PAN", view: "TRIPOD" },
  foreground_wipe_reveal: { code: "FG WIPE", view: "REVEAL" },
  crane_jib_rise: { code: "CRANE RISE", view: "ELEVATION" },
  pedestal_descend: { code: "PEDESTAL ↓", view: "VERTICAL" },
  low_angle_tilt_up: { code: "TILT-UP", view: "ELEVATION" },
  high_angle_dread: { code: "HIGH 45°", view: "ELEVATION" },
  overhead_godseye: { code: "GODS-EYE 90°", view: "VERTICAL" },
  dutch_tilt_unease: { code: "DUTCH 15°", view: "CANTED" },
  low_sweeping_ground: { code: "GROUND SKIM", view: "LOW 15CM" },
  static_locked_breathing: { code: "STATIC LOCK", view: "TRIPOD" },
  profile_60_staging: { code: "60° PROFILE", view: "STAGING" },
  dirty_ots_dialogue: { code: "DIRTY OTS", view: "180° AXIS" },
  frame_within_frame: { code: "FRAME BOX", view: "VOYEUR" },
  eye_level_symmetry: { code: "SYMMETRY", view: "1-PT PERSP" },
  handheld_track: { code: "HANDHELD", view: "CORRIDOR" },
  over_shoulder_follow: { code: "BACK FOLLOW", view: "LEAD-IN" },
  orbit_180: { code: "ORBIT 180°", view: "TOP-DOWN" },
  orbit_360_climax: { code: "ORBIT 360°", view: "CLIMAX" },
  snorricam_rig: { code: "SNORRICAM", view: "CHEST-RIG" },
  fpv_pov_immersion: { code: "FPV / POV", view: "1ST PERSON" },
  rack_focus: { code: "RACK FOCUS", view: "OPTICAL" },
  macro_ecu_detail: { code: "100MM MACRO", view: "ECU DETAIL" },
  shallow_bokeh_isolation: { code: "85MM BOKEH", view: "SHALLOW DOF" },
  bullet_time_slowmo: { code: "1000FPS", view: "BULLET-TIME" },
  dynamic_light_sweep: { code: "LIGHT SWEEP", view: "STATIC CAM" },
  match_cut_bridge: { code: "MATCH CUT", view: "GRAPHIC SYNC" },
};

const KEYFRAMES_CSS = `
@keyframes cmp-dolly-move {
  0%, 12% { transform: translateX(0px); }
  75%, 90% { transform: translateX(64px); }
  100% { transform: translateX(0px); }
}
@keyframes cmp-dolly-reticle {
  0%, 12% { transform: scale(1.25); opacity: 0.65; }
  75%, 90% { transform: scale(0.86); opacity: 1; }
  100% { transform: scale(1.25); opacity: 0.65; }
}
@keyframes cmp-dolly-out-move {
  0%, 12% { transform: translateX(64px); }
  76%, 90% { transform: translateX(0px); }
  100% { transform: translateX(64px); }
}
@keyframes cmp-dolly-out-reveal {
  0%, 24% { opacity: 0.12; }
  72%, 90% { opacity: 0.92; }
  100% { opacity: 0.12; }
}
@keyframes cmp-crash-zoom {
  0%, 28% { transform: scale(0.56); opacity: 0.7; }
  38%, 74% { transform: scale(1.36); opacity: 1; }
  88%, 100% { transform: scale(0.56); opacity: 0.7; }
}
@keyframes cmp-crash-lines {
  0%, 25%, 42%, 100% { opacity: 0; }
  33% { opacity: 0.95; }
}
@keyframes cmp-tilt-up {
  0%, 12% { transform: rotate(8deg); }
  72%, 88% { transform: rotate(-34deg); }
  100% { transform: rotate(8deg); }
}
@keyframes cmp-tilt-dot {
  0%, 12% { transform: translateY(24px); }
  72%, 88% { transform: translateY(-28px); }
  100% { transform: translateY(24px); }
}
@keyframes cmp-orbit-180 {
  0%, 10% { transform: rotate(-90deg); }
  75%, 88% { transform: rotate(90deg); }
  100% { transform: rotate(-90deg); }
}
@keyframes cmp-orbit-360 {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}
@keyframes cmp-profile-peek {
  0%, 100% { transform: translate(0px, 0px); }
  50% { transform: translate(10px, -4px); }
}
@keyframes cmp-rack-bar {
  0%, 16% { transform: translateX(0px); }
  45%, 65% { transform: translateX(80px); }
  94%, 100% { transform: translateX(0px); }
}
@keyframes cmp-rack-fg {
  0%, 20% { opacity: 1; transform: scale(1.06); }
  45%, 65% { opacity: 0.28; transform: scale(0.94); }
  94%, 100% { opacity: 1; transform: scale(1.06); }
}
@keyframes cmp-rack-bg {
  0%, 20% { opacity: 0.28; transform: scale(0.94); }
  45%, 65% { opacity: 1; transform: scale(1.08); }
  94%, 100% { opacity: 0.28; transform: scale(0.94); }
}
@keyframes cmp-handheld-cam {
  0% { transform: translate(0px, 0px) rotate(0deg); }
  20% { transform: translate(22px, -3px) rotate(-2.5deg); }
  42% { transform: translate(44px, 3px) rotate(2deg); }
  65% { transform: translate(68px, -2.5px) rotate(-2deg); }
  85% { transform: translate(82px, 2px) rotate(1.5deg); }
  100% { transform: translate(0px, 0px) rotate(0deg); }
}
@keyframes cmp-handheld-sub {
  0% { transform: translateX(0px); }
  85% { transform: translateX(82px); }
  100% { transform: translateX(0px); }
}
@keyframes cmp-vertigo-bg {
  0%, 12% { transform: scale(0.72); opacity: 0.45; }
  55%, 70% { transform: scale(1.38); opacity: 0.95; }
  100% { transform: scale(0.72); opacity: 0.45; }
}
@keyframes cmp-vertigo-cam {
  0%, 12% { transform: translateX(18px); }
  55%, 70% { transform: translateX(-14px); }
  100% { transform: translateX(18px); }
}
@keyframes cmp-snorri-world {
  0% { transform: rotate(0deg) translateX(0px); }
  22% { transform: rotate(-9deg) translateX(-10px); }
  50% { transform: rotate(8deg) translateX(12px); }
  76% { transform: rotate(-6deg) translateX(-8px); }
  100% { transform: rotate(0deg) translateX(0px); }
}
@keyframes cmp-godseye-frame {
  0%, 12% { transform: scale(0.58); opacity: 0.95; }
  75%, 88% { transform: scale(1.22); opacity: 0.6; }
  100% { transform: scale(0.58); opacity: 0.95; }
}
@keyframes cmp-whip-pan {
  0%, 26% { transform: rotate(-44deg); }
  36%, 72% { transform: rotate(44deg); }
  82%, 100% { transform: rotate(-44deg); }
}
@keyframes cmp-whip-blur {
  0%, 24%, 40%, 70%, 86%, 100% { opacity: 0; }
  30%, 76% { opacity: 0.95; }
}
@keyframes cmp-truck-slide {
  0%, 10% { transform: translateX(0px); }
  80%, 92% { transform: translateX(110px); }
  100% { transform: translateX(0px); }
}
@keyframes cmp-reveal-pan {
  0%, 14% { transform: rotate(-40deg); }
  74%, 90% { transform: rotate(38deg); }
  100% { transform: rotate(-40deg); }
}
@keyframes cmp-reveal-target {
  0%, 48% { opacity: 0.22; }
  72%, 90% { opacity: 1; }
  100% { opacity: 0.22; }
}
@keyframes cmp-wipe-slide {
  0%, 14% { transform: translateX(0px); }
  72%, 88% { transform: translateX(74px); }
  100% { transform: translateX(0px); }
}
@keyframes cmp-crane-rise {
  0%, 14% { transform: translate(0px, 0px) rotate(0deg); }
  75%, 90% { transform: translate(20px, -50px) rotate(24deg); }
  100% { transform: translate(0px, 0px) rotate(0deg); }
}
@keyframes cmp-pedestal-drop {
  0%, 14% { transform: translateY(0px); }
  75%, 90% { transform: translateY(52px); }
  100% { transform: translateY(0px); }
}
@keyframes cmp-high-press {
  0%, 14% { transform: translate(0px, 0px); }
  72%, 88% { transform: translate(18px, 14px); }
  100% { transform: translate(0px, 0px); }
}
@keyframes cmp-dutch-rock {
  0%, 100% { transform: rotate(-14deg) scale(1); }
  50% { transform: rotate(-18deg) scale(1.07); }
}
@keyframes cmp-ground-skim {
  0% { transform: translateX(0px); }
  80%, 92% { transform: translateX(108px); }
  100% { transform: translateX(0px); }
}
@keyframes cmp-rain-fall {
  0% { transform: translate(6px, -10px); opacity: 0.2; }
  50% { opacity: 0.85; }
  100% { transform: translate(-8px, 18px); opacity: 0.15; }
}
@keyframes cmp-breath-subtle {
  0%, 100% { transform: scale(1); opacity: 0.82; }
  50% { transform: scale(1.05); opacity: 1; }
}
@keyframes cmp-sym-pulse {
  0%, 100% { transform: scale(0.94); opacity: 0.72; }
  50% { transform: scale(1.09); opacity: 1; }
}
@keyframes cmp-follow-advance {
  0%, 10% { transform: translateX(0px); }
  78%, 90% { transform: translateX(68px); }
  100% { transform: translateX(0px); }
}
@keyframes cmp-fpv-scan {
  0%, 100% { transform: translateX(-16px) rotate(-5deg); }
  50% { transform: translateX(18px) rotate(5deg); }
}
@keyframes cmp-macro-pulse {
  0%, 100% { transform: scale(0.94); }
  50% { transform: scale(1.08); }
}
@keyframes cmp-bokeh-drift {
  0%, 100% { transform: translate(0px, 0px); opacity: 0.35; }
  50% { transform: translate(6px, -4px); opacity: 0.75; }
}
@keyframes cmp-bullet-arc {
  0%, 10% { transform: rotate(-28deg); }
  80%, 92% { transform: rotate(28deg); }
  100% { transform: rotate(-28deg); }
}
@keyframes cmp-light-sweep {
  0%, 10% { transform: translateX(-68px); opacity: 0.15; }
  50% { transform: translateX(0px); opacity: 0.95; }
  90%, 100% { transform: translateX(68px); opacity: 0.15; }
}
@keyframes cmp-match-flash {
  0%, 44%, 56%, 100% { opacity: 0.25; }
  50% { opacity: 1; }
}
@keyframes cmp-match-a {
  0%, 44% { opacity: 1; transform: scale(1); }
  50%, 94% { opacity: 0.2; transform: scale(0.92); }
  100% { opacity: 1; transform: scale(1); }
}
@keyframes cmp-match-b {
  0%, 44% { opacity: 0.2; transform: scale(0.92); }
  50%, 94% { opacity: 1; transform: scale(1); }
  100% { opacity: 0.2; transform: scale(0.92); }
}
`;

let stylesInjected = false;
function ensureMotionKeyframesInjected() {
  if (stylesInjected || typeof document === "undefined") return;
  const existing = document.getElementById("studio-cmp-keyframes");
  if (!existing) {
    const el = document.createElement("style");
    el.id = "studio-cmp-keyframes";
    el.textContent = KEYFRAMES_CSS;
    document.head.appendChild(el);
  }
  stylesInjected = true;
}

function CameraGlyph({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g transform={`translate(${x}, ${y})`}>
      <rect
        x="-10"
        y="-6"
        width="16"
        height="12"
        fill="#17171B"
        stroke="#B3924D"
        strokeWidth="1.6"
      />
      <polygon points="6,-4 12,-7 12,7 6,4" fill="#B3924D" />
      <circle cx="-4" cy="0" r="2" fill="#9E474B" />
    </g>
  );
}

/**
 * 60fps 黑金紅 21:9 戰術運鏡軌跡動態預覽器（完整支援全部 32 種電影運鏡語言）
 * 單例注入 CSS Keyframes，避免 32 張卡片重複掛載 style 標籤造成效能損耗
 */
export function CameraMotionPreview({
  motionType,
  active = false,
  compact = false,
}: CameraMotionPreviewProps) {
  const reactUid = React.useId();
  const safeUid = reactUid.replace(/[^a-zA-Z0-9_-]/g, "");
  const gradId = `cmp-cone-${motionType}-${safeUid}`;

  React.useEffect(() => {
    ensureMotionKeyframesInjected();
  }, []);

  const hud = MOTION_HUD_LABELS[motionType] ?? { code: "CAMERA", view: "21:9" };

  return (
    <div
      className={`relative aspect-[21/9] w-full overflow-hidden border bg-obsidian ${
        active ? "border-gold" : "border-stroke"
      }`}
    >
      <svg
        viewBox="0 0 252 108"
        className="h-full w-full block"
        role="img"
        aria-label={trDom(
          `${hud.code} 運鏡軌跡動態預覽`,
          `${hud.code} camera motion preview`
        )}
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="50%" x2="100%" y2="50%">
            <stop offset="0%" stopColor="#B3924D" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#B3924D" stopOpacity="0.03" />
          </linearGradient>
        </defs>

        {/* 暗黑雷達格線底板 */}
        <rect x="0" y="0" width="252" height="108" fill="#0D0D10" />
        <g stroke="#2E2E34" strokeWidth="0.6" opacity="0.55">
          <line x1="0" y1="27" x2="252" y2="27" />
          <line x1="0" y1="54" x2="252" y2="54" />
          <line x1="0" y1="81" x2="252" y2="81" />
          <line x1="42" y1="0" x2="42" y2="108" />
          <line x1="84" y1="0" x2="84" y2="108" />
          <line x1="126" y1="0" x2="126" y2="108" />
          <line x1="168" y1="0" x2="168" y2="108" />
          <line x1="210" y1="0" x2="210" y2="108" />
        </g>

        {/* 四角戰術取景角標 */}
        <g stroke="#5A4926" strokeWidth="1.2" fill="none">
          <path d="M6,14 L6,6 L14,6" />
          <path d="M238,6 L246,6 L246,14" />
          <path d="M6,94 L6,102 L14,102" />
          <path d="M238,102 L246,102 L246,94" />
        </g>

        {/* === 1. 緩推壓迫 slow_dolly_in === */}
        {motionType === "slow_dolly_in" && (
          <g>
            <line x1="34" y1="54" x2="176" y2="54" stroke="#5A4926" strokeWidth="1.4" strokeDasharray="4 4" />
            <polygon points="154,49 162,54 154,59" fill="#B3924D" opacity="0.7" />
            <g style={{ animation: "cmp-dolly-move 3.4s ease-in-out infinite" }}>
              <polygon points="48,54 128,24 128,84" fill={`url(#${gradId})`} />
              <CameraGlyph x={40} y={54} />
            </g>
            <g
              transform="translate(196, 54)"
              style={{ transformOrigin: "196px 54px", animation: "cmp-dolly-reticle 3.4s ease-in-out infinite" }}
            >
              <circle cx="0" cy="0" r="14" fill="none" stroke="#9E474B" strokeWidth="1.4" />
              <path d="M-18,0 L-10,0 M10,0 L18,0 M0,-18 L0,-10 M0,10 L0,18" stroke="#9E474B" strokeWidth="1.2" />
            </g>
            <circle cx="196" cy="54" r="6" fill="#FAFAFA" />
          </g>
        )}

        {/* === 2. 緩拉抽離 slow_dolly_out === */}
        {motionType === "slow_dolly_out" && (
          <g>
            <line x1="34" y1="54" x2="176" y2="54" stroke="#5A4926" strokeWidth="1.4" strokeDasharray="4 4" />
            <polygon points="56,49 48,54 56,59" fill="#B3924D" opacity="0.75" />
            {/* 後拉後才顯露的四周包圍剪影 */}
            <g style={{ animation: "cmp-dolly-out-reveal 3.6s ease-in-out infinite" }}>
              <circle cx="176" cy="24" r="4" fill="#9E474B" opacity="0.85" />
              <circle cx="176" cy="84" r="4" fill="#9E474B" opacity="0.85" />
              <circle cx="216" cy="28" r="4" fill="#71717A" />
              <circle cx="216" cy="80" r="4" fill="#71717A" />
              <rect x="164" y="16" width="64" height="76" fill="none" stroke="#5A4926" strokeWidth="1" strokeDasharray="3 3" />
            </g>
            <g style={{ animation: "cmp-dolly-out-move 3.6s ease-in-out infinite" }}>
              <polygon points="48,54 152,16 152,92" fill={`url(#${gradId})`} />
              <CameraGlyph x={40} y={54} />
            </g>
            <circle cx="196" cy="54" r="5.5" fill="#FAFAFA" />
          </g>
        )}

        {/* === 3. 極速急推衝擊 crash_zoom_in === */}
        {motionType === "crash_zoom_in" && (
          <g>
            <CameraGlyph x={36} y={54} />
            <polygon points="46,54 202,22 202,86" fill={`url(#${gradId})`} opacity="0.5" />
            <g style={{ animation: "cmp-crash-lines 2.6s linear infinite" }}>
              <line x1="78" y1="24" x2="148" y2="44" stroke="#B3924D" strokeWidth="1.5" />
              <line x1="78" y1="84" x2="148" y2="64" stroke="#B3924D" strokeWidth="1.5" />
              <line x1="72" y1="54" x2="142" y2="54" stroke="#D4BA82" strokeWidth="2" />
            </g>
            <g
              style={{
                transformOrigin: "180px 54px",
                animation: "cmp-crash-zoom 2.6s cubic-bezier(0.2, 0.9, 0.2, 1) infinite",
              }}
            >
              <rect x="158" y="34" width="44" height="40" fill="none" stroke="#9E474B" strokeWidth="1.8" />
              <circle cx="180" cy="54" r="7" fill="#FAFAFA" />
              <circle cx="180" cy="54" r="2.2" fill="#9E474B" />
            </g>
          </g>
        )}

        {/* === 4. 甩鏡急轉 whip_pan_cut === */}
        {motionType === "whip_pan_cut" && (
          <g>
            <circle cx="58" cy="30" r="6" fill="#FAFAFA" opacity="0.85" />
            <circle cx="194" cy="30" r="6" fill="#FAFAFA" />
            <circle cx="194" cy="30" r="12" fill="none" stroke="#9E474B" strokeWidth="1.5" />
            <g style={{ animation: "cmp-whip-blur 2.6s linear infinite" }}>
              <line x1="78" y1="24" x2="174" y2="24" stroke="#B3924D" strokeWidth="1.6" />
              <line x1="68" y1="31" x2="180" y2="31" stroke="#D4BA82" strokeWidth="2.2" />
              <line x1="84" y1="38" x2="168" y2="38" stroke="#B3924D" strokeWidth="1.2" />
            </g>
            <g
              style={{
                transformOrigin: "126px 84px",
                animation: "cmp-whip-pan 2.6s cubic-bezier(0.2, 0.9, 0.2, 1) infinite",
              }}
            >
              <polygon points="126,82 102,20 150,20" fill={`url(#${gradId})`} />
              <g transform="translate(126, 84) rotate(-90)">
                <CameraGlyph x={0} y={0} />
              </g>
            </g>
          </g>
        )}

        {/* === 5. 希區考克變焦 dolly_zoom === */}
        {motionType === "dolly_zoom" && (
          <g>
            <g
              style={{
                transformOrigin: "152px 54px",
                animation: "cmp-vertigo-bg 3.2s ease-in-out infinite",
              }}
            >
              <rect x="104" y="20" width="96" height="68" fill="none" stroke="#B3924D" strokeWidth="1.2" />
              <rect x="120" y="30" width="64" height="48" fill="none" stroke="#5A4926" strokeWidth="1" />
              <line x1="104" y1="20" x2="120" y2="30" stroke="#5A4926" strokeWidth="0.9" />
              <line x1="200" y1="20" x2="184" y2="30" stroke="#5A4926" strokeWidth="0.9" />
              <line x1="104" y1="88" x2="120" y2="78" stroke="#5A4926" strokeWidth="0.9" />
              <line x1="200" y1="88" x2="184" y2="78" stroke="#5A4926" strokeWidth="0.9" />
            </g>
            <rect x="140" y="42" width="24" height="24" fill="none" stroke="#9E474B" strokeWidth="1.4" />
            <circle cx="152" cy="54" r="6" fill="#FAFAFA" />
            <g style={{ animation: "cmp-vertigo-cam 3.2s ease-in-out infinite" }}>
              <CameraGlyph x={46} y={54} />
              <line x1="24" y1="74" x2="68" y2="74" stroke="#B3924D" strokeWidth="1" strokeDasharray="3 2" />
            </g>
          </g>
        )}

        {/* === 6. 側面平軌橫移 lateral_truck_track === */}
        {motionType === "lateral_truck_track" && (
          <g>
            {/* 底部滑軌 */}
            <line x1="34" y1="84" x2="218" y2="84" stroke="#B3924D" strokeWidth="1.5" />
            <line x1="34" y1="88" x2="218" y2="88" stroke="#5A4926" strokeWidth="1" />
            {/* 前景視差暗柱 */}
            <rect x="86" y="46" width="8" height="20" fill="#17171B" stroke="#71717A" strokeWidth="1.1" />
            <rect x="156" y="46" width="8" height="20" fill="#17171B" stroke="#71717A" strokeWidth="1.1" />
            {/* 同步橫移人物與相機 */}
            <g style={{ animation: "cmp-truck-slide 3.6s ease-in-out infinite" }}>
              <polygon points="62,76 42,26 82,26" fill={`url(#${gradId})`} />
              <g transform="translate(62, 82) rotate(-90)">
                <CameraGlyph x={0} y={0} />
              </g>
              <circle cx="62" cy="28" r="6" fill="#FAFAFA" />
              <circle cx="62" cy="28" r="10" fill="none" stroke="#9E474B" strokeWidth="1.1" />
            </g>
          </g>
        )}

        {/* === 7. 水平慢搖揭示 reveal_pan_horizontal === */}
        {motionType === "reveal_pan_horizontal" && (
          <g>
            {/* 左側空案几 + 右側暗處藏人 */}
            <rect x="52" y="24" width="16" height="10" fill="#17171B" stroke="#71717A" strokeWidth="1.1" />
            <g style={{ animation: "cmp-reveal-target 3.8s ease-in-out infinite" }}>
              <circle cx="196" cy="30" r="6.5" fill="#FAFAFA" />
              <circle cx="196" cy="30" r="12" fill="none" stroke="#9E474B" strokeWidth="1.5" strokeDasharray="3 2" />
            </g>
            <path d="M72,38 A76,76 0 0,1 180,38" fill="none" stroke="#5A4926" strokeWidth="1.2" strokeDasharray="4 3" />
            <g
              style={{
                transformOrigin: "126px 86px",
                animation: "cmp-reveal-pan 3.8s ease-in-out infinite",
              }}
            >
              <polygon points="126,82 104,22 148,22" fill={`url(#${gradId})`} />
              <g transform="translate(126, 86) rotate(-90)">
                <CameraGlyph x={0} y={0} />
              </g>
            </g>
          </g>
        )}

        {/* === 8. 前景遮擋穿出 foreground_wipe_reveal === */}
        {motionType === "foreground_wipe_reveal" && (
          <g>
            {/* 巨型前景暗柱遮擋 */}
            <rect x="64" y="10" width="28" height="88" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.2" />
            <line x1="68" y1="16" x2="88" y2="92" stroke="#2E2E34" strokeWidth="1" />
            <circle cx="182" cy="40" r="6.5" fill="#FAFAFA" />
            <circle cx="182" cy="40" r="12" fill="none" stroke="#9E474B" strokeWidth="1.3" />
            <line x1="48" y1="86" x2="152" y2="86" stroke="#5A4926" strokeWidth="1.2" strokeDasharray="4 3" />
            <g style={{ animation: "cmp-wipe-slide 3.6s ease-in-out infinite" }}>
              <polygon points="56,78 138,20 170,62" fill={`url(#${gradId})`} />
              <g transform="translate(54, 84) rotate(-32)">
                <CameraGlyph x={0} y={0} />
              </g>
            </g>
          </g>
        )}

        {/* === 9. 搖臂拉升俯覽 crane_jib_rise === */}
        {motionType === "crane_jib_rise" && (
          <g>
            {/* 屋簷與地面 */}
            <line x1="18" y1="90" x2="234" y2="90" stroke="#2E2E34" strokeWidth="1.4" />
            <polygon points="116,90 116,60 144,48 164,60 164,90" fill="#17171B" stroke="#71717A" strokeWidth="1.1" />
            <circle cx="204" cy="74" r="5" fill="#FAFAFA" />
            <rect x="200" y="79" width="8" height="11" fill="#FAFAFA" opacity="0.7" />
            <path d="M52,78 Q62,36 74,26" fill="none" stroke="#5A4926" strokeWidth="1.3" strokeDasharray="4 3" />
            <g
              style={{
                transformOrigin: "54px 78px",
                animation: "cmp-crane-rise 3.8s ease-in-out infinite",
              }}
            >
              <polygon points="62,78 176,58 176,96" fill={`url(#${gradId})`} />
              <CameraGlyph x={54} y={78} />
            </g>
          </g>
        )}

        {/* === 10. 垂直降落壓境 pedestal_descend === */}
        {motionType === "pedestal_descend" && (
          <g>
            <line x1="56" y1="18" x2="56" y2="92" stroke="#B3924D" strokeWidth="1.4" strokeDasharray="3 3" />
            <polygon points="51,82 56,90 61,82" fill="#B3924D" />
            {/* 上方紅燈籠 → 地面人物 */}
            <rect x="184" y="16" width="12" height="16" fill="#9E474B" opacity="0.85" />
            <line x1="190" y1="8" x2="190" y2="16" stroke="#B3924D" strokeWidth="1.2" />
            <line x1="164" y1="90" x2="220" y2="90" stroke="#2E2E34" strokeWidth="1.4" />
            <circle cx="190" cy="68" r="5.5" fill="#FAFAFA" />
            <rect x="185" y="74" width="10" height="16" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.1" />
            <g style={{ animation: "cmp-pedestal-drop 3.6s ease-in-out infinite" }}>
              <polygon points="66,24 196,10 196,42" fill={`url(#${gradId})`} />
              <CameraGlyph x={56} y={24} />
            </g>
          </g>
        )}

        {/* === 11. 低機位仰拍 low_angle_tilt_up === */}
        {motionType === "low_angle_tilt_up" && (
          <g>
            <line x1="20" y1="88" x2="232" y2="88" stroke="#2E2E34" strokeWidth="1.5" />
            <rect x="184" y="34" width="16" height="54" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.2" />
            <circle cx="192" cy="24" r="7" fill="#FAFAFA" />
            <path d="M118,86 A72,72 0 0,0 100,32" fill="none" stroke="#5A4926" strokeWidth="1.2" strokeDasharray="3 3" />
            <g
              style={{
                transformOrigin: "54px 80px",
                animation: "cmp-tilt-up 3.4s ease-in-out infinite",
              }}
            >
              <polygon points="62,80 190,46 190,102" fill={`url(#${gradId})`} />
              <CameraGlyph x={54} y={80} />
            </g>
            <g style={{ animation: "cmp-tilt-dot 3.4s ease-in-out infinite" }}>
              <circle cx="192" cy="56" r="5" fill="none" stroke="#9E474B" strokeWidth="1.6" />
              <circle cx="192" cy="56" r="1.8" fill="#9E474B" />
            </g>
          </g>
        )}

        {/* === 12. 高位壓迫俯拍 high_angle_dread === */}
        {motionType === "high_angle_dread" && (
          <g>
            <line x1="20" y1="90" x2="232" y2="90" stroke="#2E2E34" strokeWidth="1.5" />
            {/* 地面縮小的弱勢主體 */}
            <circle cx="182" cy="76" r="5" fill="#FAFAFA" />
            <rect x="177" y="81" width="10" height="9" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.1" />
            <circle cx="182" cy="80" r="14" fill="none" stroke="#9E474B" strokeWidth="1.2" strokeDasharray="3 2" />
            <line x1="66" y1="26" x2="174" y2="76" stroke="#5A4926" strokeWidth="1.1" strokeDasharray="4 3" />
            <g style={{ animation: "cmp-high-press 3.4s ease-in-out infinite" }}>
              <polygon points="62,28 184,56 158,92" fill={`url(#${gradId})`} />
              <g transform="translate(56, 24) rotate(28)">
                <CameraGlyph x={0} y={0} />
              </g>
            </g>
          </g>
        )}

        {/* === 13. 上帝視角高空俯拍 overhead_godseye === */}
        {motionType === "overhead_godseye" && (
          <g>
            <polygon points="126,54 186,38 192,46" fill="#2E2E34" opacity="0.7" />
            <g
              style={{
                transformOrigin: "126px 54px",
                animation: "cmp-godseye-frame 3.6s ease-in-out infinite",
              }}
            >
              <rect x="76" y="26" width="100" height="56" fill="none" stroke="#B3924D" strokeWidth="1.5" />
              <path
                d="M76,26 L86,26 M76,26 L76,36 M176,26 L166,26 M176,26 L176,36 M76,82 L86,82 M76,82 L76,72 M176,82 L166,82 M176,82 L176,72"
                stroke="#D4BA82"
                strokeWidth="2"
              />
            </g>
            <circle cx="126" cy="54" r="14" fill="none" stroke="#9E474B" strokeWidth="1.1" strokeDasharray="3 3" />
            <line x1="112" y1="54" x2="140" y2="54" stroke="#9E474B" strokeWidth="1" />
            <line x1="126" y1="40" x2="126" y2="68" stroke="#9E474B" strokeWidth="1" />
            <circle cx="126" cy="54" r="5" fill="#FAFAFA" />
          </g>
        )}

        {/* === 14. 荷蘭傾斜失衡 dutch_tilt_unease === */}
        {motionType === "dutch_tilt_unease" && (
          <g>
            {/* 參考水平虛線 */}
            <line x1="20" y1="54" x2="232" y2="54" stroke="#2E2E34" strokeWidth="1" strokeDasharray="4 4" />
            <g
              style={{
                transformOrigin: "126px 54px",
                animation: "cmp-dutch-rock 3.4s ease-in-out infinite",
              }}
            >
              <rect x="64" y="20" width="124" height="68" fill="none" stroke="#B3924D" strokeWidth="1.5" />
              <line x1="42" y1="74" x2="210" y2="74" stroke="#9E474B" strokeWidth="1.2" />
              <rect x="82" y="22" width="10" height="52" fill="#17171B" stroke="#71717A" strokeWidth="1" />
              <rect x="160" y="22" width="10" height="52" fill="#17171B" stroke="#71717A" strokeWidth="1" />
              <circle cx="126" cy="48" r="6" fill="#FAFAFA" />
              <rect x="120" y="55" width="12" height="19" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.1" />
            </g>
            <text x="196" y="34" fill="#9E474B" fontSize="8" fontFamily="Space Mono, monospace">
              15°
            </text>
          </g>
        )}

        {/* === 15. 貼地低掠急衝 low_sweeping_ground === */}
        {motionType === "low_sweeping_ground" && (
          <g>
            <line x1="14" y1="90" x2="238" y2="90" stroke="#FAFAFA" strokeWidth="1.5" opacity="0.65" />
            {/* 地面飛掠速度線與積水高光 */}
            <line x1="46" y1="84" x2="72" y2="84" stroke="#B3924D" strokeWidth="1.2" opacity="0.6" />
            <line x1="110" y1="86" x2="146" y2="86" stroke="#B3924D" strokeWidth="1.2" opacity="0.7" />
            <line x1="176" y1="84" x2="206" y2="84" stroke="#9E474B" strokeWidth="1.4" />
            {/* 目標雙足/落地器物 */}
            <rect x="206" y="56" width="10" height="34" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.2" />
            <circle cx="211" cy="82" r="10" fill="none" stroke="#9E474B" strokeWidth="1.3" />
            <g style={{ animation: "cmp-ground-skim 2.4s cubic-bezier(0.3, 0.8, 0.2, 1) infinite" }}>
              <polygon points="44,82 114,58 114,90" fill={`url(#${gradId})`} />
              <CameraGlyph x={34} y={82} />
            </g>
          </g>
        )}

        {/* === 16. 固定機位微呼吸 static_locked_breathing === */}
        {motionType === "static_locked_breathing" && (
          <g>
            {/* 腳架固定鎖定圖示 */}
            <line x1="42" y1="62" x2="32" y2="88" stroke="#B3924D" strokeWidth="1.3" />
            <line x1="42" y1="62" x2="52" y2="88" stroke="#B3924D" strokeWidth="1.3" />
            <polygon points="52,54 206,22 206,86" fill={`url(#${gradId})`} opacity="0.55" />
            <CameraGlyph x={42} y={54} />
            {/* 靜止畫框內流動的雨絲／風與微呼吸主體 */}
            <g style={{ animation: "cmp-rain-fall 1.8s linear infinite" }}>
              <line x1="120" y1="22" x2="112" y2="40" stroke="#B3924D" strokeWidth="1" opacity="0.7" />
              <line x1="154" y1="18" x2="146" y2="36" stroke="#FAFAFA" strokeWidth="0.9" opacity="0.5" />
              <line x1="196" y1="26" x2="188" y2="44" stroke="#B3924D" strokeWidth="1" opacity="0.65" />
              <line x1="138" y1="58" x2="130" y2="76" stroke="#FAFAFA" strokeWidth="0.9" opacity="0.5" />
            </g>
            <g style={{ transformOrigin: "172px 54px", animation: "cmp-breath-subtle 3.2s ease-in-out infinite" }}>
              <rect x="150" y="34" width="44" height="40" fill="none" stroke="#B3924D" strokeWidth="1.2" strokeDasharray="4 2" />
              <circle cx="172" cy="54" r="6" fill="#FAFAFA" />
            </g>
          </g>
        )}

        {/* === 17. 大側身 60° 窺視構圖 profile_60_staging === */}
        {motionType === "profile_60_staging" && (
          <g>
            <rect x="92" y="10" width="12" height="30" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.1" />
            <rect x="92" y="68" width="12" height="30" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.1" />
            <circle cx="182" cy="52" r="7" fill="#FAFAFA" />
            <line x1="182" y1="52" x2="162" y2="28" stroke="#B3924D" strokeWidth="1.5" />
            <path d="M168,52 A14,14 0 0,1 174,40" fill="none" stroke="#9E474B" strokeWidth="1.3" />
            <text x="148" y="45" fill="#B3924D" fontSize="8" fontFamily="Space Mono, monospace">
              60°
            </text>
            <g style={{ animation: "cmp-profile-peek 3.2s ease-in-out infinite" }}>
              <polygon points="52,58 182,36 182,68" fill={`url(#${gradId})`} />
              <line x1="56" y1="56" x2="182" y2="52" stroke="#9E474B" strokeWidth="1" strokeDasharray="3 3" />
              <CameraGlyph x={44} y={58} />
            </g>
          </g>
        )}

        {/* === 18. 過肩髒前景對峙 dirty_ots_dialogue === */}
        {motionType === "dirty_ots_dialogue" && (
          <g>
            {/* 180 度軸線鎖定線 */}
            <line x1="74" y1="68" x2="184" y2="38" stroke="#9E474B" strokeWidth="1.2" strokeDasharray="4 3" />
            {/* 前景對手虛化右肩（B） */}
            <ellipse cx="96" cy="70" rx="22" ry="12" fill="#17171B" stroke="#71717A" strokeWidth="1.4" strokeDasharray="2 2" />
            <circle cx="96" cy="70" r="6" fill="#2E2E34" stroke="#71717A" strokeWidth="1" />
            <text x="86" y="92" fill="#71717A" fontSize="7" fontFamily="Space Mono, monospace">
              OTS FG
            </text>
            {/* 銳利對焦對象（A） */}
            <g style={{ transformOrigin: "184px 38px", animation: "cmp-breath-subtle 3s ease-in-out infinite" }}>
              <circle cx="184" cy="38" r="13" fill="none" stroke="#B3924D" strokeWidth="1.4" />
              <circle cx="184" cy="38" r="6.5" fill="#FAFAFA" />
            </g>
            <polygon points="54,78 192,20 202,64" fill={`url(#${gradId})`} />
            <g transform="translate(46, 80) rotate(-18)">
              <CameraGlyph x={0} y={0} />
            </g>
          </g>
        )}

        {/* === 19. 門框畫中畫窺視 frame_within_frame === */}
        {motionType === "frame_within_frame" && (
          <g>
            {/* 厚重雙扇暗門硬框 */}
            <rect x="26" y="10" width="52" height="88" fill="#17171B" stroke="#71717A" strokeWidth="1.2" />
            <rect x="174" y="10" width="52" height="88" fill="#17171B" stroke="#71717A" strokeWidth="1.2" />
            <rect x="78" y="10" width="96" height="14" fill="#17171B" stroke="#71717A" strokeWidth="1.2" />
            {/* 內層金色鎖定門框與中央孤影 */}
            <g style={{ transformOrigin: "126px 56px", animation: "cmp-breath-subtle 3.4s ease-in-out infinite" }}>
              <rect x="84" y="28" width="84" height="66" fill="none" stroke="#B3924D" strokeWidth="1.5" />
              <circle cx="126" cy="54" r="6" fill="#FAFAFA" />
              <rect x="120" y="61" width="12" height="22" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.2" />
              <circle cx="126" cy="54" r="14" fill="none" stroke="#9E474B" strokeWidth="1.1" strokeDasharray="3 2" />
            </g>
          </g>
        )}

        {/* === 20. 單點對稱通道凝視 eye_level_symmetry === */}
        {motionType === "eye_level_symmetry" && (
          <g>
            {/* 嚴格單點透視廊道 */}
            <line x1="16" y1="10" x2="126" y2="54" stroke="#5A4926" strokeWidth="1.2" />
            <line x1="236" y1="10" x2="126" y2="54" stroke="#5A4926" strokeWidth="1.2" />
            <line x1="16" y1="98" x2="126" y2="54" stroke="#5A4926" strokeWidth="1.2" />
            <line x1="236" y1="98" x2="126" y2="54" stroke="#5A4926" strokeWidth="1.2" />
            <g style={{ transformOrigin: "126px 54px", animation: "cmp-sym-pulse 3.4s ease-in-out infinite" }}>
              <rect x="52" y="22" width="148" height="64" fill="none" stroke="#B3924D" strokeWidth="1.2" />
              <rect x="84" y="34" width="84" height="40" fill="none" stroke="#B3924D" strokeWidth="1" opacity="0.8" />
              <rect x="108" y="44" width="36" height="20" fill="none" stroke="#9E474B" strokeWidth="1.3" />
            </g>
            <circle cx="126" cy="54" r="4.5" fill="#FAFAFA" />
          </g>
        )}

        {/* === 21. 手持呼吸跟拍 handheld_track === */}
        {motionType === "handheld_track" && (
          <g>
            <line x1="18" y1="24" x2="234" y2="24" stroke="#FAFAFA" strokeWidth="1.2" opacity="0.55" />
            <line x1="18" y1="84" x2="234" y2="84" stroke="#FAFAFA" strokeWidth="1.2" opacity="0.55" />
            <path d="M36,54 Q66,46 96,56 T156,52 T212,56" fill="none" stroke="#5A4926" strokeWidth="1.3" strokeDasharray="4 3" />
            <g style={{ animation: "cmp-handheld-cam 3.6s ease-in-out infinite" }}>
              <polygon points="46,54 114,32 114,76" fill={`url(#${gradId})`} />
              <CameraGlyph x={38} y={54} />
            </g>
            <g style={{ animation: "cmp-handheld-sub 3.6s ease-in-out infinite" }}>
              <circle cx="118" cy="54" r="6" fill="#FAFAFA" />
              <circle cx="118" cy="54" r="10" fill="none" stroke="#9E474B" strokeWidth="1.2" />
            </g>
          </g>
        )}

        {/* === 22. 背後跟隨入局 over_shoulder_follow === */}
        {motionType === "over_shoulder_follow" && (
          <g>
            {/* 前方大門與未知暗廳 */}
            <rect x="166" y="10" width="10" height="24" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.1" />
            <rect x="166" y="74" width="10" height="24" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.1" />
            <circle cx="216" cy="54" r="10" fill="none" stroke="#9E474B" strokeWidth="1.2" strokeDasharray="3 2" />
            <line x1="36" y1="54" x2="206" y2="54" stroke="#5A4926" strokeWidth="1.2" strokeDasharray="4 4" />
            <g style={{ animation: "cmp-follow-advance 3.6s ease-in-out infinite" }}>
              <polygon points="46,54 140,26 140,82" fill={`url(#${gradId})`} />
              <CameraGlyph x={38} y={54} />
              {/* 前方主角背影雙肩 */}
              <ellipse cx="98" cy="54" rx="5" ry="12" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.4" />
              <circle cx="101" cy="54" r="4.5" fill="#FAFAFA" />
            </g>
          </g>
        )}

        {/* === 23. 180° 弧線環繞 orbit_180 === */}
        {motionType === "orbit_180" && (
          <g>
            <path d="M88,54 A38,38 0 0,1 164,54" fill="none" stroke="#5A4926" strokeWidth="1.4" strokeDasharray="4 3" />
            <circle cx="126" cy="54" r="38" fill="none" stroke="#2E2E34" strokeWidth="0.9" strokeDasharray="2 4" />
            <g
              style={{
                transformOrigin: "126px 54px",
                animation: "cmp-orbit-180 3.8s ease-in-out infinite",
              }}
            >
              <polygon points="126,18 104,56 148,56" fill={`url(#${gradId})`} />
              <g transform="translate(126, 16) rotate(90)">
                <CameraGlyph x={0} y={0} />
              </g>
            </g>
            <circle cx="126" cy="54" r="11" fill="none" stroke="#9E474B" strokeWidth="1.3" strokeDasharray="3 2" />
            <circle cx="126" cy="54" r="5.5" fill="#FAFAFA" />
          </g>
        )}

        {/* === 24. 360° 高潮全環繞 orbit_360_climax === */}
        {motionType === "orbit_360_climax" && (
          <g>
            <circle cx="126" cy="54" r="36" fill="none" stroke="#B3924D" strokeWidth="1.3" strokeDasharray="5 3" />
            {/* 四面包圍威脅點 */}
            <circle cx="72" cy="24" r="3" fill="#9E474B" />
            <circle cx="180" cy="24" r="3" fill="#9E474B" />
            <circle cx="72" cy="84" r="3" fill="#9E474B" />
            <circle cx="180" cy="84" r="3" fill="#9E474B" />
            <g
              style={{
                transformOrigin: "126px 54px",
                animation: "cmp-orbit-360 4s linear infinite",
              }}
            >
              <polygon points="126,19 106,56 146,56" fill={`url(#${gradId})`} />
              <g transform="translate(126, 18) rotate(90)">
                <CameraGlyph x={0} y={0} />
              </g>
            </g>
            <circle cx="126" cy="54" r="11" fill="none" stroke="#9E474B" strokeWidth="1.4" />
            <circle cx="126" cy="54" r="5.5" fill="#FAFAFA" />
          </g>
        )}

        {/* === 25. SnorriCam 主觀緊貼 snorricam_rig === */}
        {motionType === "snorricam_rig" && (
          <g>
            <g
              style={{
                transformOrigin: "126px 54px",
                animation: "cmp-snorri-world 2.6s ease-in-out infinite",
              }}
            >
              <line x1="28" y1="14" x2="28" y2="94" stroke="#2E2E34" strokeWidth="4" />
              <line x1="62" y1="10" x2="62" y2="98" stroke="#5A4926" strokeWidth="2" opacity="0.6" />
              <line x1="194" y1="12" x2="194" y2="96" stroke="#5A4926" strokeWidth="2" opacity="0.6" />
              <line x1="224" y1="14" x2="224" y2="94" stroke="#2E2E34" strokeWidth="4" />
              <line x1="16" y1="54" x2="236" y2="54" stroke="#2E2E34" strokeWidth="1.2" strokeDasharray="5 5" />
            </g>
            <line x1="88" y1="54" x2="148" y2="54" stroke="#B3924D" strokeWidth="2.4" />
            <polygon points="88,54 148,34 148,74" fill={`url(#${gradId})`} />
            <CameraGlyph x={78} y={54} />
            <rect x="140" y="42" width="24" height="24" fill="none" stroke="#9E474B" strokeWidth="1.5" />
            <circle cx="152" cy="54" r="6.5" fill="#FAFAFA" />
          </g>
        )}

        {/* === 26. 第一人稱主觀 POV fpv_pov_immersion === */}
        {motionType === "fpv_pov_immersion" && (
          <g>
            {/* 暗室內目標與主觀視線掃描 */}
            <circle cx="156" cy="40" r="6" fill="#FAFAFA" opacity="0.85" />
            <circle cx="156" cy="40" r="12" fill="none" stroke="#9E474B" strokeWidth="1.2" strokeDasharray="3 2" />
            <g
              style={{
                transformOrigin: "126px 86px",
                animation: "cmp-fpv-scan 3.4s ease-in-out infinite",
              }}
            >
              <polygon points="126,96 76,18 176,18" fill={`url(#${gradId})`} />
              {/* 人眼準星 */}
              <circle cx="126" cy="44" r="8" fill="none" stroke="#B3924D" strokeWidth="1.2" />
              <circle cx="126" cy="44" r="2" fill="#9E474B" />
              {/* 下緣伸出的雙手／提燈剪影 */}
              <path d="M88,104 L98,74 L108,76 L104,104 Z" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.2" />
              <path d="M164,104 L154,74 L144,76 L148,104 Z" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.2" />
              <circle cx="150" cy="68" r="4" fill="#B3924D" />
            </g>
          </g>
        )}

        {/* === 27. 前後景抽焦移焦 rack_focus === */}
        {motionType === "rack_focus" && (
          <g>
            <polygon points="46,54 222,20 222,88" fill={`url(#${gradId})`} />
            <CameraGlyph x={36} y={54} />
            <g
              style={{
                transformOrigin: "114px 62px",
                animation: "cmp-rack-fg 3.2s ease-in-out infinite",
              }}
            >
              <rect x="108" y="54" width="12" height="16" fill="#B3924D" />
              <text x="103" y="83" fill="#FAFAFA" fontSize="7" fontFamily="Space Mono, monospace">
                FG
              </text>
            </g>
            <g
              style={{
                transformOrigin: "194px 48px",
                animation: "cmp-rack-bg 3.2s ease-in-out infinite",
              }}
            >
              <circle cx="194" cy="48" r="8" fill="#FAFAFA" />
              <text x="186" y="72" fill="#FAFAFA" fontSize="7" fontFamily="Space Mono, monospace">
                BG
              </text>
            </g>
            <g style={{ animation: "cmp-rack-bar 3.2s ease-in-out infinite" }}>
              <line x1="114" y1="16" x2="114" y2="92" stroke="#9E474B" strokeWidth="1.6" />
              <rect x="106" y="14" width="16" height="8" fill="#9E474B" />
            </g>
          </g>
        )}

        {/* === 28. 百微極致特寫 macro_ecu_detail === */}
        {motionType === "macro_ecu_detail" && (
          <g>
            {/* 極淺微距焦平面切片 */}
            <rect x="118" y="12" width="16" height="84" fill="#B3924D" opacity="0.1" />
            <line x1="126" y1="12" x2="126" y2="96" stroke="#5A4926" strokeWidth="1" strokeDasharray="3 3" />
            <g style={{ transformOrigin: "126px 54px", animation: "cmp-macro-pulse 3s ease-in-out infinite" }}>
              <circle cx="126" cy="54" r="32" fill="none" stroke="#5A4926" strokeWidth="1" strokeDasharray="6 4" />
              <circle cx="126" cy="54" r="22" fill="none" stroke="#B3924D" strokeWidth="1.5" />
              <circle cx="126" cy="54" r="12" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.5" />
              <circle cx="126" cy="54" r="5" fill="#9E474B" />
              <circle cx="130" cy="50" r="2" fill="#FAFAFA" />
            </g>
            <path d="M90,54 L100,54 M152,54 L162,54" stroke="#B3924D" strokeWidth="1.4" />
          </g>
        )}

        {/* === 29. 長焦淺景深壓縮 shallow_bokeh_isolation === */}
        {motionType === "shallow_bokeh_isolation" && (
          <g>
            {/* 背景奶油圓形光斑 */}
            <g style={{ animation: "cmp-bokeh-drift 4s ease-in-out infinite" }}>
              <circle cx="52" cy="34" r="12" fill="#B3924D" opacity="0.16" stroke="#5A4926" strokeWidth="0.8" />
              <circle cx="80" cy="74" r="9" fill="#FAFAFA" opacity="0.12" />
              <circle cx="184" cy="30" r="14" fill="#B3924D" opacity="0.18" stroke="#5A4926" strokeWidth="0.8" />
              <circle cx="206" cy="70" r="10" fill="#9E474B" opacity="0.18" />
              <circle cx="164" cy="76" r="7" fill="#FAFAFA" opacity="0.14" />
            </g>
            {/* 焦平面內銳利孤立主體 */}
            <rect x="108" y="20" width="36" height="68" fill="none" stroke="#B3924D" strokeWidth="1.4" />
            <circle cx="126" cy="44" r="8" fill="#FAFAFA" />
            <path d="M112,80 Q126,60 140,80" fill="#17171B" stroke="#FAFAFA" strokeWidth="1.4" />
            <circle cx="126" cy="44" r="13" fill="none" stroke="#9E474B" strokeWidth="1.1" strokeDasharray="3 2" />
          </g>
        )}

        {/* === 30. 變速超慢動作定格 bullet_time_slowmo === */}
        {motionType === "bullet_time_slowmo" && (
          <g>
            {/* 半空懸停水珠與碰撞火星 */}
            <circle cx="102" cy="32" r="2.2" fill="#B3924D" />
            <circle cx="148" cy="28" r="2" fill="#FAFAFA" />
            <circle cx="158" cy="48" r="2.5" fill="#9E474B" />
            <circle cx="96" cy="52" r="1.8" fill="#FAFAFA" />
            <circle cx="114" cy="24" r="1.6" fill="#9E474B" />
            {/* 碰撞核心星爆 */}
            <circle cx="126" cy="44" r="9" fill="none" stroke="#9E474B" strokeWidth="1.5" />
            <path d="M116,44 L136,44 M126,34 L126,54 M119,37 L133,51 M133,37 L119,51" stroke="#D4BA82" strokeWidth="1.2" />
            {/* 微弧慢滑相機 */}
            <path d="M88,82 A46,46 0 0,0 164,82" fill="none" stroke="#5A4926" strokeWidth="1.3" strokeDasharray="4 3" />
            <g
              style={{
                transformOrigin: "126px 44px",
                animation: "cmp-bullet-arc 4.2s ease-in-out infinite",
              }}
            >
              <polygon points="126,84 110,46 142,46" fill={`url(#${gradId})`} />
              <g transform="translate(126, 86) rotate(-90)">
                <CameraGlyph x={0} y={0} />
              </g>
            </g>
          </g>
        )}

        {/* === 31. 定機移光（以光代鏡） dynamic_light_sweep === */}
        {motionType === "dynamic_light_sweep" && (
          <g>
            {/* 固定靜止相機 */}
            <CameraGlyph x={34} y={54} />
            <text x="20" y="72" fill="#71717A" fontSize="6.5" fontFamily="Space Mono, monospace">
              LOCKED
            </text>
            {/* 陰影中人物臉部輪廓 */}
            <circle cx="154" cy="54" r="18" fill="#17171B" stroke="#71717A" strokeWidth="1.4" />
            <circle cx="148" cy="50" r="2.2" fill="#FAFAFA" />
            <circle cx="160" cy="50" r="2.2" fill="#FAFAFA" />
            {/* 橫掃光束 */}
            <g style={{ animation: "cmp-light-sweep 3.6s ease-in-out infinite" }}>
              <polygon points="138,10 172,10 158,98 124,98" fill="#B3924D" opacity="0.28" />
              <line x1="155" y1="10" x2="141" y2="98" stroke="#D4BA82" strokeWidth="1.6" />
            </g>
          </g>
        )}

        {/* === 32. 視覺匹配轉場 match_cut_bridge === */}
        {motionType === "match_cut_bridge" && (
          <g>
            {/* 左景 A */}
            <g style={{ transformOrigin: "68px 54px", animation: "cmp-match-a 3.2s ease-in-out infinite" }}>
              <rect x="20" y="18" width="96" height="72" fill="#111114" stroke="#5A4926" strokeWidth="1.1" />
              <circle cx="68" cy="54" r="14" fill="none" stroke="#B3924D" strokeWidth="2" />
              <rect x="64" y="50" width="8" height="8" fill="#B3924D" />
              <text x="26" y="30" fill="#71717A" fontSize="7" fontFamily="Space Mono, monospace">
                SHOT A
              </text>
            </g>
            {/* 右景 B（同座標圓形幾何匹配） */}
            <g style={{ transformOrigin: "184px 54px", animation: "cmp-match-b 3.2s ease-in-out infinite" }}>
              <rect x="136" y="18" width="96" height="72" fill="#111114" stroke="#B3924D" strokeWidth="1.3" />
              <circle cx="184" cy="54" r="14" fill="#FAFAFA" opacity="0.9" />
              <circle cx="184" cy="54" r="14" fill="none" stroke="#9E474B" strokeWidth="1.4" />
              <text x="142" y="30" fill="#B3924D" fontSize="7" fontFamily="Space Mono, monospace">
                SHOT B
              </text>
            </g>
            {/* 中央硬切同步脈衝線 */}
            <g style={{ animation: "cmp-match-flash 3.2s ease-in-out infinite" }}>
              <line x1="126" y1="12" x2="126" y2="96" stroke="#9E474B" strokeWidth="2" />
              <polygon points="120,54 126,48 132,54 126,60" fill="#9E474B" />
            </g>
          </g>
        )}
      </svg>

      {/* HUD 微型標牌（固定暗底 #0D0D10，採用固定高對比亮色確保淺色模式仍符合 WCAG AA） */}
      <div
        className={`pointer-events-none absolute flex items-center gap-1 font-mono-tech leading-none ${
          compact ? "top-2 left-2.5 text-[7.5px]" : "top-2.5 left-3.5 text-[9px] gap-1.5"
        }`}
      >
        <span className={`${compact ? "h-1 w-1" : "h-1.5 w-1.5"} rounded-full bg-signal animate-pulse`} />
        <span className="text-[#D4BA82] font-bold tracking-wider">{hud.code}</span>
      </div>
      {!compact && (
        <div className="pointer-events-none absolute bottom-2.5 right-3.5 font-mono-tech text-[9px] leading-none text-[#A1A1AA]">
          {hud.view} · 21:9
        </div>
      )}
    </div>
  );
}
