---
name: "Monochrome Atelier × Brushed Antique Gold"
description: "Dual-mode Studio Canvas design system: black/white/neutral-gray surfaces paired with restrained brushed antique gold (#B3924D dark / #8A6B2D light), clean 4px–6px minimalist hairline corners, orthogonal stepped connectors, and low-saturation burgundy strictly reserved for LIVE dots, errors, and destructive actions."
---

## Overview

Monochrome Atelier × Brushed Antique Gold（黑白灰 × 沉穩拉絲暗金雙模式工作台）is the active visual specification for **Free Studio Canvas** across both the Desktop Workbench and the Mobile / Foldable PWA Shell, supporting seamless one-click switching between **深黑暗金（Dark Mode，預設）** and **淺白暗金（Light Mode）**.

Matte monochrome black/white/graphite surfaces keep video frames and storyboard keyframes center-stage without visual glare, accented by **沉穩拉絲暗金（Brushed Antique Gold）** and crisp **4px–6px minimalist hairline corners** inspired by boutique cinema color-grading suites.

## Colors

**ABSOLUTE COLOR DISCIPLINE**: Strictly Black, White, Neutral Graphite Grays, and Brushed Antique Gold. A restrained low-saturation deep wine red (`signal`) is strictly reserved for `● LIVE` status dots, error banners/toasts, and destructive delete confirmations — never for everyday navigation, nodes, or primary actions.

```yaml
dark-mode (default):
  obsidian: "#0A0A0C"
  surface: "#121215"
  panel: "#18181C"
  panel-high: "#222228"
  stroke: "#2E2E35"
  ink: "#F3F3F4"
  gold: "#B3924D"
  gold-light: "#CCB074"
  gold-deep: "#8A6D32"
  gold-border: "#5A4926"
  signal-dot-only: "#8F3A3E"

light-mode:
  obsidian: "#F3F3F1"
  surface: "#FAFAFA"
  panel: "#FFFFFF"
  panel-high: "#ECECE8"
  stroke: "#D6D6D1"
  ink: "#141417"
  gold: "#8A6B2D"
  gold-light: "#705622"
  gold-deep: "#644C1D"
  gold-border: "#C2A870"
  signal-dot-only: "#872D32"
```

## Typography

**Noto Sans TC** for razor-sharp Traditional Chinese UI copy, **Space Grotesk** for technical headers, and **Space Mono** (`tabular-nums`) for telemetry readouts (`$128.50 USD`, `12,000 pts`, `01·AST`–`05·RES`, `#14`).

```yaml
typography:
  headline-lg:
    fontFamily: "Space Grotesk"
    fontSize: 20px
    fontWeight: 700
    lineHeight: 28px
    letterSpacing: 0.2px
  headline-lg-mobile:
    fontFamily: "Space Grotesk"
    fontSize: 18px
    fontWeight: 700
    lineHeight: 24px
    letterSpacing: 0.1px
  headline-md:
    fontFamily: "Noto Sans TC"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-md:
    fontFamily: "Noto Sans TC"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Noto Sans TC"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.2px
  label-sm:
    fontFamily: "Space Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.4px
  input-mobile:
    fontFamily: "Noto Sans TC"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Noto Sans TC"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Noto Sans TC"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0.2px
```

## Layout & Spacing

- **Desktop Workbench (`1440×900`)**: Single-row `48px` (`h-12`) Top Command Bar, full-bleed infinite node canvas with `28px` brushed-gold micro-grid (`rgba(179, 146, 77, 0.05)` in dark mode / `rgba(138, 107, 45, 0.06)` in light mode), orthogonal stepped polyline circuit connectors (`2px–2.5px` stroke with square/circle port anchors), and `336px` Right Inspector Panel featuring circular ring balance gauges.
- **Mobile & Foldable PWA Shell (`390×884`–`800×900`)**: Single-row `48px` Top HUD Bar with circular balance icon, 4-stage strip + clip switcher, focused storyboard card with `21:9` preview, horizontally scrollable critique chips (`>=44px` touch targets), `16px` critique input, sticky AI Director dispatch deck, and 4-tab bottom navigation (`Ideas` / `Approve` / `Breakdown` / `Review`).

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  page-margin: 16px
```

## Elevation & Depth

Tonal layering from `#0A0A0C` (`obsidian`) canvas void to `#121215` (`surface`) command bays and `#18181C` (`panel`) node cards, separated by crisp `1px` graphite (`#2E2E35`) and brushed antique gold (`#5A4926`) hairline borders. Active selection uses a `2px` `#B3924D` border with subtle `rgba(179, 146, 77, 0.12)` ambient glow.

## Shapes

Clean **4px–6px minimalist hairline corners** across cards (`6px`), buttons/chips (`4px`), and subtle micro-badges (`2px`), paired with `1px` crisp graphite/gold strokes for boutique cinema grading-suite precision.

```yaml
rounded:
  none: 0px
  sm: 2px
  DEFAULT: 4px
  md: 6px
  full: 9999px
```

## Motion & Micro-interaction

Immediate, mechanical state transitions under `100ms` (`ease-out`) on `opacity` and `color` only.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
```

## Voice & Content Strategy

Concise, authoritative Traditional Chinese production terminology (`示範電影專案`, `EP01 夜幕序章`, `想法演變`, `復刻工作室`, `範本庫 (8)`, `平台餘額`, `待審核 (1)`, `人工核准 ON`, `21:9 審片室`, `派發演算`) paired with monospace telemetry codes (`01·AST`, `02·PRM`, `03·IMG`, `04·VID`, `05·RES`).
