import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:41730",
      "/mcp": "http://127.0.0.1:41730",
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, "/");
          if (normalized.includes("commonjsHelpers")) {
            return "react-vendor";
          }
          if (!normalized.includes("/node_modules/")) return;
          if (
            normalized.includes("/node_modules/@xyflow/") ||
            normalized.includes("/node_modules/d3-") ||
            normalized.includes("/node_modules/classcat/")
          ) {
            return "xyflow-vendor";
          }
          if (normalized.includes("/node_modules/lucide-react/")) {
            return "lucide-icons";
          }
          if (
            normalized.includes("/node_modules/react/") ||
            normalized.includes("/node_modules/react-dom/") ||
            normalized.includes("/node_modules/scheduler/") ||
            normalized.includes("/node_modules/zustand/") ||
            normalized.includes("/node_modules/use-sync-external-store/")
          ) {
            return "react-vendor";
          }
          if (normalized.includes("/node_modules/zod/")) {
            return "zod-vendor";
          }
        },
      },
    },
  },
});
