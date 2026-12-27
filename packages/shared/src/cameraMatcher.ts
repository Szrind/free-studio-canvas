import { CameraMotionTypeSchema, type CameraMotionType } from "./style.js";

export interface CameraKeywordRule {
  id: CameraMotionType;
  zhName: string;
  enHint: string;
  keywords: Array<{ term: string; weight: number }>;
}

/**
 * 32 種標準運鏡基準卡之中英文／簡繁／口語關鍵字權重表（關鍵字表為純線性掃描；行首時間碼正則嚴格避免相鄰量詞，並先截斷行首前綴以杜絕 ReDoS）
 */
export const CAMERA_STYLE_KEYWORD_RULES: readonly CameraKeywordRule[] = [
  {
    id: "dolly_zoom",
    zhName: "希區考克變焦",
    enHint: "dolly zoom / vertigo",
    keywords: [
      { term: "希區考克", weight: 12 },
      { term: "希区柯克", weight: 12 },
      { term: "dolly zoom", weight: 12 },
      { term: "dolly-zoom", weight: 12 },
      { term: "vertigo", weight: 10 },
      { term: "滑動變焦", weight: 10 },
      { term: "滑动变焦", weight: 10 },
      { term: "空間塌縮", weight: 8 },
      { term: "空间塌缩", weight: 8 },
      { term: "眩暈變焦", weight: 9 },
      { term: "眩晕变焦", weight: 9 },
    ],
  },
  {
    id: "snorricam_rig",
    zhName: "SnorriCam 胸架緊貼",
    enHint: "snorricam / chest rig",
    keywords: [
      { term: "snorricam", weight: 14 },
      { term: "胸架", weight: 11 },
      { term: "胸前支架", weight: 11 },
      { term: "chest-rig", weight: 11 },
      { term: "chest rig", weight: 11 },
      { term: "chest-mounted", weight: 10 },
      { term: "鎖死角色臉部", weight: 8 },
      { term: "锁死角色脸部", weight: 8 },
    ],
  },
  {
    id: "bullet_time_slowmo",
    zhName: "變速超慢動作定格",
    enHint: "bullet-time / 1000fps",
    keywords: [
      { term: "子彈時間", weight: 12 },
      { term: "子弹时间", weight: 12 },
      { term: "bullet-time", weight: 12 },
      { term: "bullet time", weight: 12 },
      { term: "1000fps", weight: 11 },
      { term: "超慢動作", weight: 10 },
      { term: "超慢动作", weight: 10 },
      { term: "speed-ramp", weight: 10 },
      { term: "speed ramp", weight: 10 },
      { term: "慢動作定格", weight: 9 },
      { term: "慢动作定格", weight: 9 },
      { term: "時間凝結", weight: 8 },
      { term: "时间凝结", weight: 8 },
      { term: "慢放", weight: 6 },
    ],
  },
  {
    id: "rack_focus",
    zhName: "前後景抽焦移焦",
    enHint: "rack focus",
    keywords: [
      { term: "rack focus", weight: 12 },
      { term: "抽焦", weight: 11 },
      { term: "移焦", weight: 11 },
      { term: "拉焦", weight: 10 },
      { term: "焦點切換", weight: 9 },
      { term: "焦点切换", weight: 9 },
      { term: "焦平面切換", weight: 9 },
      { term: "焦平面切换", weight: 9 },
      { term: "前後景焦", weight: 8 },
      { term: "前后景焦", weight: 8 },
    ],
  },
  {
    id: "crash_zoom_in",
    zhName: "極速急推衝擊",
    enHint: "crash zoom",
    keywords: [
      { term: "crash zoom", weight: 12 },
      { term: "急推", weight: 10 },
      { term: "猛推", weight: 10 },
      { term: "驟推", weight: 9 },
      { term: "骤推", weight: 9 },
      { term: "急推變焦", weight: 11 },
      { term: "急推变焦", weight: 11 },
      { term: "快速變焦", weight: 9 },
      { term: "快速变焦", weight: 9 },
      { term: "snap zoom", weight: 10 },
    ],
  },
  {
    id: "whip_pan_cut",
    zhName: "甩鏡急轉",
    enHint: "whip pan",
    keywords: [
      { term: "whip pan", weight: 12 },
      { term: "甩鏡", weight: 11 },
      { term: "甩镜", weight: 11 },
      { term: "急甩", weight: 10 },
      { term: "快甩", weight: 10 },
      { term: "高速橫甩", weight: 11 },
      { term: "高速横甩", weight: 11 },
      { term: "橫向甩動", weight: 10 },
      { term: "横向甩动", weight: 10 },
      { term: "swish pan", weight: 10 },
    ],
  },
  {
    id: "orbit_360_climax",
    zhName: "360° 高潮全環繞",
    enHint: "360 orbit",
    keywords: [
      { term: "360°", weight: 12 },
      { term: "360度", weight: 12 },
      { term: "360 ", weight: 9 },
      { term: "全環繞", weight: 11 },
      { term: "全环绕", weight: 11 },
      { term: "環繞一圈", weight: 10 },
      { term: "环绕一圈", weight: 10 },
      { term: "旋轉一整圈", weight: 10 },
      { term: "旋转一整圈", weight: 10 },
      { term: "full orbit", weight: 11 },
    ],
  },
  {
    id: "orbit_180",
    zhName: "180° 弧線環繞",
    enHint: "180 arc orbit",
    keywords: [
      { term: "180°", weight: 12 },
      { term: "180度", weight: 12 },
      { term: "弧線環繞", weight: 11 },
      { term: "弧线环绕", weight: 11 },
      { term: "半圓環繞", weight: 10 },
      { term: "半圆环绕", weight: 10 },
      { term: "半圈繞拍", weight: 10 },
      { term: "半圈绕拍", weight: 10 },
      { term: "繞拍", weight: 8 },
      { term: "绕拍", weight: 8 },
      { term: "弧形環繞", weight: 10 },
      { term: "弧形环绕", weight: 10 },
      { term: "側弧環繞", weight: 12 },
      { term: "侧弧环绕", weight: 12 },
      { term: "二百四十度", weight: 11 },
      { term: "九十度側弧", weight: 11 },
      { term: "九十度侧弧", weight: 11 },
      { term: "大環繞", weight: 10 },
      { term: "大环绕", weight: 10 },
      { term: "環繞", weight: 6 },
      { term: "环绕", weight: 6 },
      { term: "orbit", weight: 8 },
      { term: "arc shot", weight: 8 },
    ],
  },
  {
    id: "fpv_pov_immersion",
    zhName: "第一人稱主觀 POV",
    enHint: "first-person pov",
    keywords: [
      { term: "第一人稱", weight: 12 },
      { term: "第一人称", weight: 12 },
      { term: "主觀視角", weight: 10 },
      { term: "主观视角", weight: 10 },
      { term: "人眼視角", weight: 10 },
      { term: "人眼视角", weight: 10 },
      { term: "first-person", weight: 11 },
      { term: "pov", weight: 9 },
      { term: "fpv", weight: 9 },
    ],
  },
  {
    id: "overhead_godseye",
    zhName: "上帝視角垂直俯拍",
    enHint: "overhead / god's-eye 90",
    keywords: [
      { term: "上帝視角", weight: 12 },
      { term: "上帝视角", weight: 12 },
      { term: "垂直俯拍", weight: 11 },
      { term: "正上方俯拍", weight: 10 },
      { term: "90度垂直", weight: 10 },
      { term: "90°", weight: 8 },
      { term: "god's-eye", weight: 11 },
      { term: "godseye", weight: 11 },
      { term: "top-down", weight: 10 },
      { term: "overhead", weight: 9 },
      { term: "鳥瞰", weight: 7 },
      { term: "鸟瞰", weight: 7 },
    ],
  },
  {
    id: "dutch_tilt_unease",
    zhName: "荷蘭傾斜失衡",
    enHint: "dutch angle / canted",
    keywords: [
      { term: "荷蘭斜角", weight: 12 },
      { term: "荷兰斜角", weight: 12 },
      { term: "荷蘭傾斜", weight: 12 },
      { term: "荷兰倾斜", weight: 12 },
      { term: "dutch angle", weight: 12 },
      { term: "dutch tilt", weight: 12 },
      { term: "canted", weight: 10 },
      { term: "側傾", weight: 7 },
      { term: "侧倾", weight: 7 },
      { term: "傾斜構圖", weight: 9 },
      { term: "倾斜构图", weight: 9 },
    ],
  },
  {
    id: "low_sweeping_ground",
    zhName: "貼地低掠急衝",
    enHint: "ground skim / low sweep",
    keywords: [
      { term: "貼地低掠", weight: 12 },
      { term: "贴地低掠", weight: 12 },
      { term: "貼地急衝", weight: 11 },
      { term: "贴地急冲", weight: 11 },
      { term: "離地", weight: 8 },
      { term: "离地", weight: 8 },
      { term: "貼地", weight: 7 },
      { term: "贴地", weight: 7 },
      { term: "ground-skim", weight: 11 },
      { term: "ground skim", weight: 11 },
    ],
  },
  {
    id: "macro_ecu_detail",
    zhName: "百微極致特寫",
    enHint: "100mm macro / ecu",
    keywords: [
      { term: "百微", weight: 12 },
      { term: "100mm", weight: 10 },
      { term: "微距", weight: 10 },
      { term: "macro", weight: 10 },
      { term: "極致特寫", weight: 10 },
      { term: "极致特写", weight: 10 },
      { term: "大特寫", weight: 7 },
      { term: "大特写", weight: 7 },
      { term: "extreme close-up", weight: 9 },
      { term: "ecu", weight: 7 },
    ],
  },
  {
    id: "shallow_bokeh_isolation",
    zhName: "長焦淺景深壓縮",
    enHint: "85mm telephoto bokeh",
    keywords: [
      { term: "長焦淺景深", weight: 12 },
      { term: "长焦浅景深", weight: 12 },
      { term: "圓形光斑", weight: 9 },
      { term: "圆形光斑", weight: 9 },
      { term: "奶油虛化", weight: 9 },
      { term: "奶油虚化", weight: 9 },
      { term: "bokeh", weight: 9 },
      { term: "135mm", weight: 8 },
      { term: "85mm", weight: 7 },
      { term: "長焦壓縮", weight: 10 },
      { term: "长焦压缩", weight: 10 },
      { term: "淺景深", weight: 6 },
      { term: "浅景深", weight: 6 },
    ],
  },
  {
    id: "dynamic_light_sweep",
    zhName: "定機移光（以光代鏡）",
    enHint: "moving light sweep",
    keywords: [
      { term: "定機移光", weight: 12 },
      { term: "定机移光", weight: 12 },
      { term: "以光代鏡", weight: 12 },
      { term: "以光代镜", weight: 12 },
      { term: "light sweep", weight: 11 },
      { term: "光束橫掃", weight: 9 },
      { term: "光束横扫", weight: 9 },
      { term: "光影橫掃", weight: 9 },
      { term: "光影横扫", weight: 9 },
      { term: "燈光掃過", weight: 8 },
      { term: "灯光扫过", weight: 8 },
    ],
  },
  {
    id: "match_cut_bridge",
    zhName: "視覺匹配轉場",
    enHint: "graphic match cut",
    keywords: [
      { term: "匹配轉場", weight: 12 },
      { term: "匹配转场", weight: 12 },
      { term: "視覺匹配", weight: 11 },
      { term: "视觉匹配", weight: 11 },
      { term: "動作匹配", weight: 9 },
      { term: "动作匹配", weight: 9 },
      { term: "match cut", weight: 12 },
      { term: "match-cut", weight: 12 },
    ],
  },
  {
    id: "foreground_wipe_reveal",
    zhName: "前景遮擋穿出",
    enHint: "foreground wipe reveal",
    keywords: [
      { term: "前景遮擋", weight: 11 },
      { term: "前景遮挡", weight: 11 },
      { term: "穿出遮蔽", weight: 11 },
      { term: "foreground wipe", weight: 12 },
      { term: "fg wipe", weight: 11 },
      { term: "遮擋揭示", weight: 10 },
      { term: "遮挡揭示", weight: 10 },
      { term: "抹鏡", weight: 9 },
      { term: "抹镜", weight: 9 },
    ],
  },
  {
    id: "crane_jib_rise",
    zhName: "搖臂拉升俯覽",
    enHint: "crane / jib rise",
    keywords: [
      { term: "搖臂拉升", weight: 12 },
      { term: "摇臂拉升", weight: 12 },
      { term: "螺旋爬升", weight: 11 },
      { term: "緩慢上拉", weight: 10 },
      { term: "缓慢上拉", weight: 10 },
      { term: "搖臂", weight: 9 },
      { term: "摇臂", weight: 9 },
      { term: "拉升", weight: 8 },
      { term: "升空", weight: 8 },
      { term: "crane", weight: 9 },
      { term: "jib", weight: 9 },
      { term: "升降拉升", weight: 10 },
    ],
  },
  {
    id: "pedestal_descend",
    zhName: "垂直降落壓境",
    enHint: "pedestal drop-down",
    keywords: [
      { term: "垂直降落", weight: 12 },
      { term: "垂直下降", weight: 11 },
      { term: "垂直沉降", weight: 11 },
      { term: "pedestal", weight: 11 },
      { term: "下壓降落", weight: 10 },
      { term: "下压降落", weight: 10 },
      { term: "緩緩下降", weight: 8 },
      { term: "缓缓下降", weight: 8 },
      { term: "俯搖下降", weight: 8 },
      { term: "俯摇下降", weight: 8 },
    ],
  },
  {
    id: "lateral_truck_track",
    zhName: "側面平軌橫移",
    enHint: "lateral truck slider",
    keywords: [
      { term: "平軌橫移", weight: 12 },
      { term: "平轨横移", weight: 12 },
      { term: "橫移滑軌", weight: 11 },
      { term: "横移滑轨", weight: 11 },
      { term: "側面橫移", weight: 10 },
      { term: "侧面横移", weight: 10 },
      { term: "平行橫移", weight: 10 },
      { term: "平行横移", weight: 10 },
      { term: "平行急跟", weight: 11 },
      { term: "貼身高速橫移", weight: 12 },
      { term: "贴身高速横移", weight: 12 },
      { term: "lateral track", weight: 11 },
      { term: "truck", weight: 8 },
      { term: "slider", weight: 8 },
      { term: "橫移", weight: 7 },
      { term: "横移", weight: 7 },
    ],
  },
  {
    id: "reveal_pan_horizontal",
    zhName: "水平慢搖揭示",
    enHint: "slow reveal pan",
    keywords: [
      { term: "水平慢搖", weight: 12 },
      { term: "水平慢摇", weight: 12 },
      { term: "橫搖揭示", weight: 11 },
      { term: "横摇揭示", weight: 11 },
      { term: "橫搖掃鏡", weight: 12 },
      { term: "横摇扫镜", weight: 12 },
      { term: "橫掃", weight: 8 },
      { term: "横扫", weight: 8 },
      { term: "緩搖", weight: 9 },
      { term: "缓摇", weight: 9 },
      { term: "橫搖", weight: 8 },
      { term: "横摇", weight: 8 },
      { term: "微搖", weight: 8 },
      { term: "微摇", weight: 8 },
      { term: "slow pan", weight: 10 },
      { term: "reveal pan", weight: 11 },
      { term: "右搖", weight: 7 },
      { term: "右摇", weight: 7 },
      { term: "左搖", weight: 7 },
      { term: "左摇", weight: 7 },
    ],
  },
  {
    id: "low_angle_tilt_up",
    zhName: "低機位仰拍",
    enHint: "low-angle tilt-up",
    keywords: [
      { term: "低機位仰拍", weight: 12 },
      { term: "低机位仰拍", weight: 12 },
      { term: "低角仰拍", weight: 11 },
      { term: "極低仰拍", weight: 12 },
      { term: "极低仰拍", weight: 12 },
      { term: "檐角仰拍", weight: 11 },
      { term: "低角緩推", weight: 9 },
      { term: "低角缓推", weight: 9 },
      { term: "仰拍", weight: 9 },
      { term: "仰搖", weight: 9 },
      { term: "仰摇", weight: 9 },
      { term: "仰角", weight: 8 },
      { term: "low-angle", weight: 10 },
      { term: "low angle", weight: 10 },
      { term: "tilt-up", weight: 10 },
      { term: "tilt up", weight: 10 },
    ],
  },
  {
    id: "high_angle_dread",
    zhName: "高位壓迫俯拍",
    enHint: "high-angle 45",
    keywords: [
      { term: "高位俯拍", weight: 11 },
      { term: "高位壓迫", weight: 11 },
      { term: "高位压迫", weight: 11 },
      { term: "高角俯拍", weight: 10 },
      { term: "高斜俯拍", weight: 11 },
      { term: "高空斜墜", weight: 11 },
      { term: "高空斜坠", weight: 11 },
      { term: "垂直跟降", weight: 11 },
      { term: "俯衝", weight: 9 },
      { term: "俯冲", weight: 9 },
      { term: "高角度", weight: 9 },
      { term: "45度", weight: 8 },
      { term: "45°", weight: 8 },
      { term: "high-angle", weight: 10 },
      { term: "high angle", weight: 10 },
      { term: "俯視", weight: 6 },
      { term: "俯视", weight: 6 },
      { term: "俯拍", weight: 7 },
    ],
  },
  {
    id: "dirty_ots_dialogue",
    zhName: "過肩髒前景對峙",
    enHint: "dirty ots",
    keywords: [
      { term: "過肩髒前景", weight: 12 },
      { term: "过肩脏前景", weight: 12 },
      { term: "髒前景", weight: 10 },
      { term: "脏前景", weight: 10 },
      { term: "dirty ots", weight: 12 },
      { term: "over-the-shoulder", weight: 10 },
      { term: "過肩", weight: 9 },
      { term: "过肩", weight: 9 },
      { term: "ots", weight: 8 },
    ],
  },
  {
    id: "profile_60_staging",
    zhName: "大側身 60° 窺視構圖",
    enHint: "60 profile staging",
    keywords: [
      { term: "60度側臉", weight: 11 },
      { term: "60度侧脸", weight: 11 },
      { term: "60°", weight: 9 },
      { term: "大側身", weight: 11 },
      { term: "大侧身", weight: 11 },
      { term: "profile", weight: 7 },
      { term: "three-quarter profile", weight: 10 },
      { term: "側身窺視", weight: 10 },
      { term: "侧身窥视", weight: 10 },
    ],
  },
  {
    id: "frame_within_frame",
    zhName: "門框畫中畫窺視",
    enHint: "frame within a frame",
    keywords: [
      { term: "畫中畫", weight: 11 },
      { term: "画中画", weight: 11 },
      { term: "門框構圖", weight: 10 },
      { term: "门框构图", weight: 10 },
      { term: "門框窺視", weight: 10 },
      { term: "门框窥视", weight: 10 },
      { term: "frame-within-a-frame", weight: 12 },
      { term: "frame within", weight: 11 },
      { term: "窗格窺視", weight: 9 },
      { term: "窗格窥视", weight: 9 },
    ],
  },
  {
    id: "eye_level_symmetry",
    zhName: "單點對稱通道凝視",
    enHint: "symmetrical corridor",
    keywords: [
      { term: "單點對稱", weight: 12 },
      { term: "单点对称", weight: 12 },
      { term: "單點透視", weight: 10 },
      { term: "单点透视", weight: 10 },
      { term: "對稱通道", weight: 11 },
      { term: "对称通道", weight: 11 },
      { term: "嚴格對稱", weight: 10 },
      { term: "严格对称", weight: 10 },
      { term: "symmetrical", weight: 9 },
      { term: "one-point", weight: 9 },
    ],
  },
  {
    id: "over_shoulder_follow",
    zhName: "背後跟隨入局",
    enHint: "back-follow lead-in",
    keywords: [
      { term: "背後跟隨", weight: 12 },
      { term: "背后跟随", weight: 12 },
      { term: "背後跟拍", weight: 11 },
      { term: "背后跟拍", weight: 11 },
      { term: "背影跟隨", weight: 10 },
      { term: "背影跟随", weight: 10 },
      { term: "back-follow", weight: 11 },
      { term: "back follow", weight: 11 },
      { term: "背後推進", weight: 9 },
      { term: "背后推进", weight: 9 },
    ],
  },
  {
    id: "handheld_track",
    zhName: "手持呼吸跟拍",
    enHint: "handheld follow track",
    keywords: [
      { term: "手持跟拍", weight: 12 },
      { term: "手持呼吸", weight: 12 },
      { term: "肩扛手持", weight: 11 },
      { term: "肩扛跟拍", weight: 11 },
      { term: "handheld", weight: 10 },
      { term: "手持", weight: 8 },
      { term: "跟拍", weight: 7 },
      { term: "急跟", weight: 9 },
      { term: "追滑", weight: 9 },
      { term: "跟搖", weight: 8 },
      { term: "跟摇", weight: 8 },
    ],
  },
  {
    id: "slow_dolly_out",
    zhName: "緩拉抽離",
    enHint: "slow dolly-out",
    keywords: [
      { term: "緩拉抽離", weight: 12 },
      { term: "缓拉抽离", weight: 12 },
      { term: "慢拉", weight: 10 },
      { term: "緩拉", weight: 10 },
      { term: "缓拉", weight: 10 },
      { term: "緩慢後拉", weight: 11 },
      { term: "缓慢后拉", weight: 11 },
      { term: "極緩後拉", weight: 11 },
      { term: "极缓后拉", weight: 11 },
      { term: "高速倒退", weight: 10 },
      { term: "疾撤", weight: 9 },
      { term: "後拉", weight: 9 },
      { term: "后拉", weight: 9 },
      { term: "拉遠", weight: 8 },
      { term: "拉远", weight: 8 },
      { term: "dolly-out", weight: 11 },
      { term: "dolly out", weight: 11 },
      { term: "pull-back", weight: 10 },
      { term: "pull back", weight: 10 },
    ],
  },
  {
    id: "slow_dolly_in",
    zhName: "緩推逼近",
    enHint: "slow dolly-in",
    keywords: [
      { term: "緩推逼近", weight: 12 },
      { term: "缓推逼近", weight: 12 },
      { term: "極慢推近", weight: 11 },
      { term: "极慢推近", weight: 11 },
      { term: "緩慢前推", weight: 10 },
      { term: "缓慢前推", weight: 10 },
      { term: "dolly-in", weight: 11 },
      { term: "dolly in", weight: 11 },
      { term: "緩推", weight: 8 },
      { term: "缓推", weight: 8 },
      { term: "慢推", weight: 8 },
      { term: "推近", weight: 7 },
      { term: "微推", weight: 7 },
      { term: "前推", weight: 7 },
      { term: "推進", weight: 6 },
      { term: "推进", weight: 6 },
      { term: "前衝", weight: 9 },
      { term: "前冲", weight: 9 },
    ],
  },
  {
    id: "static_locked_breathing",
    zhName: "固定機位微呼吸",
    enHint: "locked-off static",
    keywords: [
      { term: "固定機位", weight: 10 },
      { term: "固定机位", weight: 10 },
      { term: "固定鏡頭", weight: 10 },
      { term: "固定镜头", weight: 10 },
      { term: "locked-off", weight: 11 },
      { term: "static tripod", weight: 11 },
      { term: "static", weight: 7 },
      { term: "靜止機位", weight: 9 },
      { term: "静止机位", weight: 9 },
      { term: "微呼吸", weight: 8 },
      { term: "抗壓", weight: 7 },
      { term: "抗压", weight: 7 },
      { term: "固定", weight: 6 },
    ],
  },
] as const;

export interface InferredCameraResult {
  cameraStyleId: CameraMotionType;
  matched: boolean;
  score: number;
}

/**
 * 依據文字描述自動推斷對應的 32 種標準運鏡基準卡 ID（線性掃描、零正則回溯風險）
 */
export function inferCameraStyleId(
  text: string,
  fallback: CameraMotionType = "static_locked_breathing"
): InferredCameraResult {
  const safeInput = typeof text === "string" ? text : "";
  const cleaned = safeInput.slice(0, 2000).trim();
  if (!cleaned) {
    return { cameraStyleId: fallback, matched: false, score: 0 };
  }

  // 1. 若本身就是合法 CameraMotionType ID，直接命中
  const exact = CameraMotionTypeSchema.safeParse(cleaned);
  if (exact.success) {
    return { cameraStyleId: exact.data, matched: true, score: 100 };
  }

  const lower = cleaned.toLowerCase();

  // 2. 檢查是否內嵌明確的 CameraMotionType ID
  for (const rule of CAMERA_STYLE_KEYWORD_RULES) {
    if (lower.includes(rule.id)) {
      return { cameraStyleId: rule.id, matched: true, score: 50 };
    }
  }

  // 3. 關鍵字加權評分
  let bestId: CameraMotionType = fallback;
  let bestScore = 0;

  for (const rule of CAMERA_STYLE_KEYWORD_RULES) {
    let score = 0;
    for (const kw of rule.keywords) {
      if (lower.includes(kw.term.toLowerCase())) {
        score += kw.weight;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = rule.id;
    }
  }

  return {
    cameraStyleId: bestId,
    matched: bestScore > 0,
    score: bestScore,
  };
}

export interface ParsedPromptShotSegment {
  shotNumber: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  timeRangeLabel: string;
  shotSize?: string;
  summary: string;
  cameraStyleId: CameraMotionType;
  matched: boolean;
}

export interface ParsedPromptShotsResult {
  isMultiShot: boolean;
  segments: ParsedPromptShotSegment[];
}

const MAX_PARSE_CHARS = 20_000;
const MAX_PARSE_SEGMENTS = 16;
const MAX_LINE_PREFIX_CHARS = 240;

// 行首前綴已截斷至 240 字，採固定錨點線性匹配（零回溯風險）
const SHOT_PREFIX_RE =
  /^(?:[-*•]\s*)?(?:(SH|Shot|分镜|分鏡|镜头|鏡頭|镜|鏡)\s*(\d{1,3})|第\s*(\d{1,2})\s*[镜鏡]|(S)(\d{1,3})(?=[\s:：·、,，.\-\[(（]))(?:[:：·、,，.\-]\s*|\s+)?(.*)$/i;
const BRACKET_TIME_RANGE_RE =
  /^\[(?:(\d{1,2}):([0-5]\d(?:\.\d{1,2})?)|(\d{1,3}(?:\.\d{1,2})?)(?:s|秒)?)\s*[-–—~～至]\s*(?:(\d{1,2}):([0-5]\d(?:\.\d{1,2})?)|(\d{1,3}(?:\.\d{1,2})?)(?:s|秒)?)\](?:[:：、，,])?\s*(.*)$/i;
const PAREN_TIME_RANGE_PREFIX_RE =
  /^[（(](?:(\d{1,2}):([0-5]\d(?:\.\d{1,2})?)|(\d{1,3}(?:\.\d{1,2})?)(?:s|秒)?)\s*[-–—~～至]\s*(?:(\d{1,2}):([0-5]\d(?:\.\d{1,2})?)|(\d{1,3}(?:\.\d{1,2})?)(?:s|秒)?)[）)](?:[:：、，,])?\s*(.*)$/i;
const BARE_TIME_RANGE_RE =
  /^(?:(\d{1,2}):([0-5]\d(?:\.\d{1,2})?)\s*[-–—~～至]\s*(\d{1,2}):([0-5]\d(?:\.\d{1,2})?)|(\d{1,3}(?:\.\d{1,2})?)(?:s|秒)?\s*[-–—~～至]\s*(\d{1,3}(?:\.\d{1,2})?)(?:s|秒))(?:[:：、，,])?\s*(.*)$/i;
const NON_SHOT_LINE_RE =
  /^(?:[-*•]\s*)?(?:[【\[]\s*)?(?:全局基準|全局基准|全局鎖|全局锁|母色卡|色彩鎖|色彩锁|資產鎖|资产锁|素材鎖定|素材锁定|統一守則|统一守则|统一规则|統一規則|角色鎖定|角色锁定|音畫基準|音画基准|禁止事項|禁止事项)/;
const TRANSITION_TAIL_RE = /(?:转场|轉場)\s*[:：].*$/;

function parseTimeToken(
  minStr: string | undefined,
  secStr: string | undefined,
  plainSecStr: string | undefined
): number {
  if (minStr !== undefined && secStr !== undefined) {
    return Number.parseInt(minStr, 10) * 60 + Number.parseFloat(secStr);
  }
  return Number.parseFloat(plainSecStr || "0");
}

function formatSecLabel(sec: number): string {
  return Number.isInteger(sec) ? String(sec) : String(Number(sec.toFixed(2)));
}

function stripTransitionTail(text: string): string {
  const idx = text.search(TRANSITION_TAIL_RE);
  return idx >= 0 ? text.slice(0, idx).trim() : text.trim();
}

function inferCameraFromShotBody(body: string): InferredCameraResult {
  const cleanedBody = stripTransitionTail(body);
  // 首句優先（通常是機位焦段與運鏡定義），避免被後段動作或下一鏡轉場誤判
  const firstPeriod = cleanedBody.search(/[。；\n]/);
  const leadSentence =
    firstPeriod > 0 && firstPeriod <= 120
      ? cleanedBody.slice(0, firstPeriod)
      : cleanedBody.slice(0, 65);
  const leadResult = inferCameraStyleId(leadSentence);
  if (leadResult.matched) {
    return leadResult;
  }
  return inferCameraStyleId(cleanedBody);
}

const KNOWN_SHOT_SIZES = [
  "大遠景",
  "大远景",
  "大全景",
  "中全景",
  "中近景",
  "大特寫",
  "大特写",
  "極近特寫",
  "极近特写",
  "過肩近景",
  "过肩近景",
  "側臉近景",
  "侧脸近景",
  "遠景",
  "远景",
  "全景",
  "中景",
  "近景",
  "特寫",
  "特写",
];

function extractShotSize(text: string): string | undefined {
  const head = text.slice(0, 60);
  for (const sz of KNOWN_SHOT_SIZES) {
    if (head.includes(sz)) return sz;
  }
  return undefined;
}

/**
 * 從完整提示詞純文字中拆解各分鏡時間段與對應標準運鏡 ID（線性逐行掃描、上限 20k 字／16 鏡，絕不拋錯）
 */
export function parsePromptShotSegments(promptText: string): ParsedPromptShotsResult {
  const safeInput = typeof promptText === "string" ? promptText : "";
  const safeText = safeInput.slice(0, MAX_PARSE_CHARS);
  const lines = safeText.split(/\r?\n/);

  const segments: ParsedPromptShotSegment[] = [];
  let cursorSec = 0;

  for (let i = 0; i < lines.length && segments.length < MAX_PARSE_SEGMENTS; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;

    // 跳過素材鎖定、統一守則、全局基準等非分鏡說明行
    if (NON_SHOT_LINE_RE.test(rawLine)) {
      continue;
    }

    const prefix = rawLine.slice(0, MAX_LINE_PREFIX_CHARS);
    const tail = rawLine.length > MAX_LINE_PREFIX_CHARS ? rawLine.slice(MAX_LINE_PREFIX_CHARS) : "";

    let explicitShotNum: number | null = null;
    let hasExplicitShotPrefix = false;
    let afterShotPrefix = prefix;
    const shotPrefixMatch = SHOT_PREFIX_RE.exec(prefix);
    if (shotPrefixMatch) {
      const parsedNum = Number.parseInt(
        shotPrefixMatch[2] || shotPrefixMatch[3] || shotPrefixMatch[5],
        10
      );
      if (Number.isFinite(parsedNum) && parsedNum >= 1 && parsedNum <= 99) {
        explicitShotNum = parsedNum;
        hasExplicitShotPrefix = Boolean(
          shotPrefixMatch[1] || shotPrefixMatch[3] || shotPrefixMatch[4]
        );
        afterShotPrefix = (shotPrefixMatch[6] || "").trimStart();
      }
    }

    const tm =
      BRACKET_TIME_RANGE_RE.exec(afterShotPrefix) ||
      PAREN_TIME_RANGE_PREFIX_RE.exec(afterShotPrefix);
    const bareTm = !tm ? BARE_TIME_RANGE_RE.exec(afterShotPrefix) : null;
    if (tm || bareTm) {
      const startSec = tm
        ? parseTimeToken(tm[1], tm[2], tm[3])
        : bareTm![1] !== undefined
        ? parseTimeToken(bareTm![1], bareTm![2], undefined)
        : Number.parseFloat(bareTm![5] || "0");
      const endSec = tm
        ? parseTimeToken(tm[4], tm[5], tm[6])
        : bareTm![3] !== undefined
        ? parseTimeToken(bareTm![3], bareTm![4], undefined)
        : Number.parseFloat(bareTm![6] || "0");
      const rest = `${(tm ? tm[7] : bareTm![7]) || ""}${tail}`.trim();
      if (Number.isFinite(startSec) && Number.isFinite(endSec) && endSec > startSec) {
        const num = explicitShotNum ?? segments.length + 1;
        const shotNumber = `SH${String(num).padStart(2, "0")}`;
        const durationSec = Number((endSec - startSec).toFixed(2));
        const inferred = inferCameraFromShotBody(rest || rawLine);
        const bodyClean = stripTransitionTail(rest);
        segments.push({
          shotNumber,
          startSec,
          endSec,
          durationSec: Math.max(0.5, durationSec),
          timeRangeLabel: `${formatSecLabel(startSec)}-${formatSecLabel(endSec)}s`,
          shotSize: extractShotSize(bodyClean),
          summary:
            bodyClean.replace(/^[（(][^）)]{0,40}[）)]\s*[:：]?\s*/, "").slice(0, 80) ||
            rawLine.slice(0, 80),
          cameraStyleId: inferred.cameraStyleId,
          matched: inferred.matched,
        });
        cursorSec = endSec;
        continue;
      }
    }

    // 純分鏡編號行（無時間碼）：僅接受明確的分鏡／鏡頭／第N鏡／Shot／SH／S 前綴
    if (explicitShotNum !== null && hasExplicitShotPrefix) {
      const rest = `${afterShotPrefix}${tail}`.trim();
      if (rest.length > 0) {
        const startSec = cursorSec;
        const endSec = cursorSec + 3;
        const inferred = inferCameraFromShotBody(rest);
        const bodyClean = stripTransitionTail(rest);
        segments.push({
          shotNumber: `SH${String(explicitShotNum).padStart(2, "0")}`,
          startSec,
          endSec,
          durationSec: 3,
          timeRangeLabel: `${formatSecLabel(startSec)}-${formatSecLabel(endSec)}s`,
          shotSize: extractShotSize(bodyClean),
          summary: bodyClean.slice(0, 80) || rawLine.slice(0, 80),
          cameraStyleId: inferred.cameraStyleId,
          matched: inferred.matched,
        });
        cursorSec = endSec;
      }
    }
  }

  if (segments.length > 0) {
    return {
      isMultiShot: segments.length >= 2,
      segments,
    };
  }

  // 無明確時間碼時，回傳單段 fallback（isMultiShot: false，供手動一鍵補單張卡使用）
  const fallbackInferred = inferCameraFromShotBody(safeText.slice(0, 600));
  return {
    isMultiShot: false,
    segments: safeText.trim()
      ? [
          {
            shotNumber: "SH01",
            startSec: 0,
            endSec: 5,
            durationSec: 5,
            timeRangeLabel: "0-5s",
            shotSize: extractShotSize(safeText),
            summary: safeText.trim().slice(0, 80),
            cameraStyleId: fallbackInferred.cameraStyleId,
            matched: fallbackInferred.matched,
          },
        ]
      : [],
  };
}

/**
 * 格式化 32 張標準運鏡速查表，供提示詞編譯器強制注入給所有 AI 編導引擎
 */
export function formatCompactCameraStyleIndex(
  cameraStyles?: ReadonlyArray<{ id: string; name: string; feelingEffect?: string; focalLengthHint?: string }>
): string {
  if (cameraStyles && cameraStyles.length > 0) {
    return cameraStyles
      .map(
        (c) =>
          `- \`${c.id}\`｜${c.name}${c.focalLengthHint ? ` (${c.focalLengthHint})` : ""}${
            c.feelingEffect ? `｜體感：${c.feelingEffect}` : ""
          }`
      )
      .join("\n");
  }
  return CAMERA_STYLE_KEYWORD_RULES.map(
    (r) => `- \`${r.id}\`｜${r.zhName} (${r.enHint})`
  ).join("\n");
}
