export interface TacticalCritiqueChip {
  id: string;
  group: "鏡頭演技" | "聲景節奏" | "引擎路由";
  groupEn: "Camera & Acting" | "Sound & Pacing" | "Engine Routing";
  label: string;
  labelEn: string;
  text: string;
  textEn: string;
}

/**
 * 12 顆電影實戰分鏡戰術點評晶片（桌機／手機共用，搭配系統語音鍵盤 5 秒改鏡）
 */
export const STORYBOARD_TACTICAL_CHIPS: TacticalCritiqueChip[] = [
  // 鏡頭／演技（6 顆）
  {
    id: "avoid_85mm_front",
    group: "鏡頭演技",
    groupEn: "Camera & Acting",
    label: "避85mm正臉",
    labelEn: "Avoid 85mm front",
    text: "避免85mm正臉特寫，改為60°側臉或下頷薄唇近景防臉崩與拒片；",
    textEn:
      "Avoid an 85mm straight-on close-up; switch to a 60° profile or jaw/lips tight shot to prevent face distortion and moderation rejection; ",
  },
  {
    id: "side_60_deg",
    group: "鏡頭演技",
    groupEn: "Camera & Acting",
    label: "改60°大側身",
    labelEn: "60° side angle",
    text: "改為60°大側身站位與視線偏移，防止角色出戲偷看鏡頭；",
    textEn:
      "Reposition to a 60° side-angle stance with off-axis eyeline to prevent the character from breaking character and looking into the lens; ",
  },
  {
    id: "protective_layer",
    group: "鏡頭演技",
    groupEn: "Camera & Acting",
    label: "加強保護層壓抑",
    labelEn: "Add restraint layer",
    text: "加強情緒保護層：先以細微指節/吞嚥/下頷微繃克制撐住，再於尾半拍露裂縫；",
    textEn:
      "Strengthen emotional restraint: hold back with subtle knuckles, swallowing, or a tight jaw first, then let a crack show in the final half-beat; ",
  },
  {
    id: "motivated_camera",
    group: "鏡頭演技",
    groupEn: "Camera & Acting",
    label: "補有動機運鏡",
    labelEn: "Motivated camera",
    text: "補足有動機運鏡（起幅→觸發動作→落幅封口），避免死板平移或無故空推；",
    textEn:
      "Add motivated camera movement (opening frame -> trigger action -> settled closing frame), avoiding flat pans or unmotivated push-ins; ",
  },
  {
    id: "split_two_shots",
    group: "鏡頭演技",
    groupEn: "Camera & Acting",
    label: "拆成兩鏡",
    labelEn: "Split into 2 shots",
    text: "此鏡資訊量過載，請拆為兩顆連貫硬切鏡（先大動作環境、後微表情落點）；",
    textEn:
      "This shot is overloaded; split it into two hard-cut consecutive shots (wide action/environment first, micro-expression payoff second); ",
  },
  {
    id: "delete_shot",
    group: "鏡頭演技",
    groupEn: "Camera & Acting",
    label: "刪除此鏡",
    labelEn: "Delete shot",
    text: "此鏡拖慢張力節奏，請直接刪除並確認前後鏡連續性；",
    textEn:
      "This shot drags down tension and pacing; delete it and verify continuity between adjacent shots; ",
  },
  // 聲景／節奏（4 顆）
  {
    id: "trim_dialogue",
    group: "聲景節奏",
    groupEn: "Sound & Pacing",
    label: "台詞超速精簡",
    labelEn: "Trim dialogue",
    text: "精簡對白字數壓回 ≤3–4字/秒，留出停頓氣口避免切點吞字；",
    textEn:
      "Trim dialogue pacing down to ≤3–4 chars/sec (or crisp short phrases) and leave breathing room so lines aren't clipped at the cut; ",
  },
  {
    id: "cold_wind_sound",
    group: "聲景節奏",
    groupEn: "Sound & Pacing",
    label: "暗夜改平緩冷風",
    labelEn: "Gentle night breeze",
    text: "聲景改為「平緩冷風輕拂枯草細碎沙沙聲」，嚴禁呼嘯與鬼嘯雜音；",
    textEn:
      "Change ambience to a gentle cold breeze softly rustling dry grass; avoid howling wind or eerie shrieking artifacts; ",
  },
  {
    id: "clear_knock_ghost",
    group: "聲景節奏",
    groupEn: "Sound & Pacing",
    label: "清空畫內防自敲門",
    labelEn: "Keep trigger off-screen",
    text: "將環境觸發源明確移至畫外或鎖定角色雙手位置，防止畫面中角色自己異動；",
    textEn:
      "Move the environmental sound/action trigger clearly off-screen or lock the character's hands in frame to prevent unintended self-motion; ",
  },
  {
    id: "tight_12_15s",
    group: "聲景節奏",
    groupEn: "Sound & Pacing",
    label: "壓進12-15s大招",
    labelEn: "Tighten to 12-15s",
    text: "濃縮高張力動作至 12–15 秒緊湊段落，移除無戲鋪陳過場；",
    textEn:
      "Compress the high-tension beat into a tight 12–15s sequence and remove dead transitional padding; ",
  },
  // 引擎路由（2 顆）
  {
    id: "route_seedance",
    group: "引擎路由",
    groupEn: "Engine Routing",
    label: "改Seedance微表情",
    labelEn: "Route: Seedance expr",
    text: "本段重點為臉部細膩微表情與多輪對白，建議改派 Seedance 2.5 Flash 專線；",
    textEn:
      "This clip centers on subtle facial micro-expressions and multi-turn dialogue; route it to Seedance 2.5 Flash; ",
  },
  {
    id: "route_wan30",
    group: "引擎路由",
    groupEn: "Engine Routing",
    label: "改Wan3.0防軟審核",
    labelEn: "Route: Wan 3.0",
    text: "含暗黑民俗或重度冷兵器寫實衝突，改派 Wan 3.0 並將敏感詞轉純視覺物理解描；",
    textEn:
      "Contains dark folklore or intense melee realism; route to Wan 3.0 and translate sensitive terms into neutral physical visual descriptions; ",
  },
];
