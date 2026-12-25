import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { useIdeaStore } from "./ideaStore";
import "./index.css";

// 防部署後舊 chunk 404 白屏（M-P0-2）：先將未送草稿 flush 至 localStorage，60 秒內限單次安全 reload
const CHUNK_RELOAD_KEY = "studio_chunk_reload_ts";
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  useIdeaStore.getState().flushDraftsToStorage();
  const now = Date.now();
  const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || "0");
  if (now - last > 60_000) {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
    window.location.reload();
  }
});

// 註冊極簡防卡死 Service Worker（有新版僅發出自訂事件提示，絕不在打字時強刷）
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        const notifyUpdate = (worker: ServiceWorker | null) => {
          if (!worker) return;
          window.dispatchEvent(
            new CustomEvent("studio:sw-update-available", { detail: { worker } })
          );
        };
        if (reg.waiting) notifyUpdate(reg.waiting);
        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              notifyUpdate(installing);
            }
          });
        });
      })
      .catch(() => {
        // 非 HTTPS 或受限瀏覽器靜默略過
      });
  });
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
