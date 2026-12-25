export interface TacticalCritiqueChip {
  id: string;
  group: "鏡頭演技" | "聲景節奏" | "引擎路由";
  label: string;
  text: string;
}

/**
 * 12 顆電影實戰分鏡戰術點評晶片（桌機／手機共用，搭配系統語音鍵盤 5 秒改鏡）
 */
export const STORYBOARD_TACTICAL_CHIPS: TacticalCritiqueChip[] = [
  // 鏡頭／演技（6 顆）
  {
    id: "avoid_85mm_front",
    group: "鏡頭演技",
    label: "避85mm正臉",
    text: "避免85mm正臉特寫，改為60°側臉或下頷薄唇近景防臉崩與拒片；",
  },
  {
    id: "side_60_deg",
    group: "鏡頭演技",
    label: "改60°大側身",
    text: "改為60°大側身站位與視線偏移，防止角色出戲偷看鏡頭；",
  },
  {
    id: "protective_layer",
    group: "鏡頭演技",
    label: "加強保護層壓抑",
    text: "加強情緒保護層：先以細微指節/吞嚥/下頷微繃克制撐住，再於尾半拍露裂縫；",
  },
  {
    id: "motivated_camera",
    group: "鏡頭演技",
    label: "補有動機運鏡",
    text: "補足有動機運鏡（起幅→觸發動作→落幅封口），避免死板平移或無故空推；",
  },
  {
    id: "split_two_shots",
    group: "鏡頭演技",
    label: "拆成兩鏡",
    text: "此鏡資訊量過載，請拆為兩顆連貫硬切鏡（先大動作環境、後微表情落點）；",
  },
  {
    id: "delete_shot",
    group: "鏡頭演技",
    label: "刪除此鏡",
    text: "此鏡拖慢張力節奏，請直接刪除並確認前後鏡連續性；",
  },
  // 聲景／節奏（4 顆）
  {
    id: "trim_dialogue",
    group: "聲景節奏",
    label: "台詞超速精簡",
    text: "精簡對白字數壓回 ≤3–4字/秒，留出停頓氣口避免切點吞字；",
  },
  {
    id: "cold_wind_sound",
    group: "聲景節奏",
    label: "暗夜改平緩冷風",
    text: "聲景改為「平緩冷風輕拂枯草細碎沙沙聲」，嚴禁呼嘯與鬼嘯雜音；",
  },
  {
    id: "clear_knock_ghost",
    group: "聲景節奏",
    label: "清空畫內防自敲門",
    text: "將環境觸發源明確移至畫外或鎖定角色雙手位置，防止畫面中角色自己異動；",
  },
  {
    id: "tight_12_15s",
    group: "聲景節奏",
    label: "壓進12-15s大招",
    text: "濃縮高張力動作至 12–15 秒緊湊段落，移除無戲鋪陳過場；",
  },
  // 引擎路由（2 顆）
  {
    id: "route_seedance",
    group: "引擎路由",
    label: "改Seedance微表情",
    text: "本段重點為臉部細膩微表情與多輪對白，建議改派 Seedance 2.5 Flash 專線；",
  },
  {
    id: "route_wan30",
    group: "引擎路由",
    label: "改Wan3.0防軟審核",
    text: "含暗黑民俗或重度冷兵器寫實衝突，改派 Wan 3.0 並將敏感詞轉純視覺物理解描；",
  },
];
