const CACHE_NAME = "studio-canvas-shell-v1";
const PRECACHE_URLS = ["/offline.html", "/icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).catch(() => {})
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // /api/*、/mcp、SSE 與跨網域請求 100% bypass，絕不攔截串流或回假快取
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/mcp") ||
    req.headers.get("accept")?.includes("text/event-stream")
  ) {
    return;
  }

  // 僅對頁面導航採 NetworkFirst（7 秒逾時或斷網即降級至離線靈感速記頁）
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        try {
          const networkResp = await fetch(req, { signal: controller.signal });
          clearTimeout(timer);
          return networkResp;
        } catch {
          clearTimeout(timer);
          const cachedOffline = await caches.match("/offline.html");
          if (cachedOffline) return cachedOffline;
          return new Response(
            "Unable to reach Free Studio Canvas server. Please check your network, Tailscale, or Cloudflare Tunnel connection. / 無法連線至工作台伺服器，請檢查網路、Tailscale 或 Cloudflare Tunnel 連線。",
            {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            }
          );
        }
      })()
    );
  }
});
