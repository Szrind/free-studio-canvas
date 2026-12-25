/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        obsidian: "rgb(var(--c-obsidian) / <alpha-value>)",
        surface: "rgb(var(--c-surface) / <alpha-value>)",
        panel: "rgb(var(--c-panel) / <alpha-value>)",
        "panel-high": "rgb(var(--c-panel-high) / <alpha-value>)",
        stroke: "rgb(var(--c-stroke) / <alpha-value>)",
        ink: "rgb(var(--c-ink) / <alpha-value>)",
        gold: {
          DEFAULT: "rgb(var(--c-gold) / <alpha-value>)",
          light: "rgb(var(--c-gold-light) / <alpha-value>)",
          deep: "rgb(var(--c-gold-deep) / <alpha-value>)",
          border: "rgb(var(--c-gold-border) / <alpha-value>)",
          muted: "rgb(var(--c-gold-muted) / <alpha-value>)",
        },
        signal: {
          DEFAULT: "rgb(var(--c-signal) / <alpha-value>)",
          bright: "rgb(var(--c-signal-bright) / <alpha-value>)",
          dark: "rgb(var(--c-signal-dark) / <alpha-value>)",
        },
        zinc: {
          50: "rgb(var(--c-zinc-50) / <alpha-value>)",
          100: "rgb(var(--c-zinc-100) / <alpha-value>)",
          200: "rgb(var(--c-zinc-200) / <alpha-value>)",
          300: "rgb(var(--c-zinc-300) / <alpha-value>)",
          400: "rgb(var(--c-zinc-400) / <alpha-value>)",
          500: "rgb(var(--c-zinc-500) / <alpha-value>)",
          600: "rgb(var(--c-zinc-600) / <alpha-value>)",
          700: "rgb(var(--c-zinc-700) / <alpha-value>)",
          800: "rgb(var(--c-zinc-800) / <alpha-value>)",
          900: "rgb(var(--c-zinc-900) / <alpha-value>)",
          950: "rgb(var(--c-zinc-950) / <alpha-value>)",
        },
      },
      fontFamily: {
        display: ["Space Grotesk", "Noto Sans TC", "Microsoft JhengHei", "system-ui", "sans-serif"],
        sans: ["Noto Sans TC", "Microsoft JhengHei", "system-ui", "sans-serif"],
        mono: ["Space Mono", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
    },
  },
  plugins: [],
};
