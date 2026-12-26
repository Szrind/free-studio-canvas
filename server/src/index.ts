import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import { ZodError } from "zod";
import { StudioError } from "@studio/shared";
import { loadConfig, type AppConfig } from "./config.js";
import { sanitizeClientErrorMessage } from "./core/errorSanitize.js";
import { StudioEventBus } from "./core/eventBus.js";
import { ProjectStore } from "./core/store.js";
import { ReplicationService } from "./core/replicationService.js";
import { JobRunner } from "./core/jobRunner.js";
import { IdeaStore } from "./core/ideaStore.js";
import { IdeaContextCompiler } from "./core/ideaContextCompiler.js";
import { AgentRunManager } from "./core/agentRunManager.js";
import { TelegramNotifier } from "./core/telegramNotifier.js";
import { ProductionService } from "./core/productionService.js";
import { RenoiseAuthManager } from "./providers/renoiseAuth.js";
import { RenoiseMcpClient } from "./providers/renoiseMcpClient.js";
import { registerApiRoutes } from "./routes/api.js";
import { registerIdeaRoutes } from "./routes/ideaApi.js";
import { registerProductionRoutes } from "./routes/productionRoutes.js";
import { registerMcpHttpEndpoint } from "./mcp/httpTransport.js";

function isLoopbackHostname(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  return clean === "127.0.0.1" || clean === "localhost" || clean === "::1";
}

function normalizeHostHeader(rawHostHeader: string, protocolHint?: string): string {
  const raw = rawHostHeader.split(",")[0].trim().toLowerCase();
  if (!raw) return "";
  try {
    const scheme = protocolHint === "https:" ? "https" : "http";
    return new URL(`${scheme}://${raw}`).host.toLowerCase();
  } catch {
    return raw;
  }
}

function extractHostHostname(rawHostHeader: string): string {
  const raw = rawHostHeader.split(",")[0].trim().toLowerCase();
  if (!raw) return "";
  try {
    return new URL(`http://${raw}`).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return "";
  }
}

function isAllowedHostInUnauthMode(rawHostHeader: string, config: AppConfig): boolean {
  if (!rawHostHeader) return false;
  const hostname = extractHostHostname(rawHostHeader);
  if (!hostname) return false;
  if (isLoopbackHostname(hostname)) return true;

  const normalizedHttp = normalizeHostHeader(rawHostHeader, "http:");
  const normalizedHttps = normalizeHostHeader(rawHostHeader, "https:");
  if (config.publicBaseUrl) {
    try {
      const pubHost = new URL(config.publicBaseUrl).host.toLowerCase();
      if (pubHost === normalizedHttp || pubHost === normalizedHttps) return true;
    } catch {
      // ignore invalid PUBLIC_BASE_URL
    }
  }
  for (const allowed of config.allowedOrigins) {
    try {
      const allowedHost = new URL(allowed).host.toLowerCase();
      if (allowedHost === normalizedHttp || allowedHost === normalizedHttps) return true;
    } catch {
      // ignore invalid origin
    }
  }
  return false;
}

export function isLoopbackPeer(req: FastifyRequest): boolean {
  const addr = String(req.socket?.remoteAddress || "").toLowerCase();
  const plain = addr.startsWith("::ffff:") ? addr.slice(7) : addr;
  return plain === "::1" || plain === "127.0.0.1" || plain.startsWith("127.");
}

function isAllowedOrigin(
  originHeader: string,
  req: FastifyRequest,
  config: AppConfig
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }

  const normalizedOrigin = parsed.origin;
  if (config.allowedOrigins.includes(normalizedOrigin)) {
    return true;
  }

  if (config.publicBaseUrl) {
    try {
      if (new URL(config.publicBaseUrl).origin === normalizedOrigin) {
        return true;
      }
    } catch {
      // ignore invalid PUBLIC_BASE_URL
    }
  }

  if (isLoopbackHostname(parsed.hostname)) {
    return true;
  }

  // When auth token is enabled, allow same-origin reverse-proxy hosts (e.g. Tailscale Serve / Cloudflare Tunnel / Caddy)
  // When auth token is NOT set, do NOT trust arbitrary Host headers to defend against DNS rebinding.
  if (config.authToken || config.allowUnauthRemote) {
    const rawHost = normalizeHostHeader(String(req.headers.host || ""), parsed.protocol);
    // X-Forwarded-Host 只在本機反向代理（loopback peer）或明確設定 TRUST_PROXY=true 時才採信，
    // 避免遠端客戶端以偽造 Origin + X-Forwarded-Host 繞過同源檢查。
    const trustFwdHost = config.trustProxy || isLoopbackPeer(req);
    const rawFwdHost = trustFwdHost
      ? normalizeHostHeader(String(req.headers["x-forwarded-host"] || ""), parsed.protocol)
      : "";
    const originHost = parsed.host.toLowerCase();
    if ((rawHost && originHost === rawHost) || (rawFwdHost && originHost === rawFwdHost)) {
      return true;
    }
  }

  return false;
}

export async function createAppServer() {
  const config = loadConfig();
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL || "info",
    },
    bodyLimit: 64 * 1024 * 1024,
  });

  // 嚴格 CORS 控管：預設拒絕外部網域反射（不再使用 origin: true），僅放行白名單、PUBLIC_BASE_URL、loopback 或已認證同源
  await app.register(cors, {
    delegator: (req, cb) => {
      const origin = req.headers.origin;
      if (!origin || !isAllowedOrigin(origin, req, config)) {
        cb(null, { origin: false, credentials: false });
        return;
      }
      cb(null, { origin: true, credentials: false });
    },
  });

  // 主動跨站 Origin ＋ 無 Token 模式 Host 標頭攔截：防禦惡意網站跨站讀寫（含 GET DNS rebinding / no-cors POST）及 Cookie CSRF
  app.addHook("onRequest", async (req, reply) => {
    const cleanPath = req.url.split("?")[0];
    if (
      cleanPath === "/api/health" ||
      cleanPath === "/api/renoise/oauth/callback" ||
      (!cleanPath.startsWith("/api/") && !cleanPath.startsWith("/mcp"))
    ) {
      return;
    }
    const origin = req.headers.origin;
    if (origin && !isAllowedOrigin(origin, req, config)) {
      return reply.code(403).send({
        error: {
          code: "FORBIDDEN_ORIGIN",
          message:
            "Cross-origin request blocked. Add this origin to ALLOWED_ORIGINS in .env if intentional.",
        },
      });
    }
    // 無 token 本機模式下額外驗證 Host 標頭，防止同源 GET 請求（不送 Origin）經 DNS rebinding 讀取本機資料
    if (!config.authToken && !config.allowUnauthRemote) {
      const hostHeader = String(req.headers.host || "");
      if (!isAllowedHostInUnauthMode(hostHeader, config)) {
        return reply.code(403).send({
          error: {
            code: "FORBIDDEN_HOST",
            message:
              "Unexpected Host header blocked in unauthenticated localhost mode (DNS rebinding protection). Set STUDIO_AUTH_TOKEN or PUBLIC_BASE_URL.",
          },
        });
      }
    }
  });

  await app.register(multipart, {
    limits: {
      fileSize: Math.max(520, config.maxVideoSizeMb + 20) * 1024 * 1024,
      files: 5,
    },
  });

  // 選配存取密碼鎖（當 STUDIO_AUTH_TOKEN 有值時保護 /api 與 /mcp，僅接受 Authorization: Bearer 或 HttpOnly Cookie，禁用 ?token= 以免殘留於日誌／瀏覽紀錄）
  if (config.authToken) {
    app.addHook("onRequest", async (req, reply) => {
      const cleanPath = req.url.split("?")[0];
      if (
        cleanPath === "/api/health" ||
        cleanPath === "/api/renoise/oauth/callback" ||
        (!cleanPath.startsWith("/api/") && !cleanPath.startsWith("/mcp"))
      ) {
        return;
      }
      const authHeader = req.headers.authorization || "";
      const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      let cookieToken = "";
      const rawCookie = req.headers.cookie || "";
      for (const part of rawCookie.split(";")) {
        const idx = part.indexOf("=");
        if (idx > 0 && part.slice(0, idx).trim() === "fsc_auth") {
          try {
            cookieToken = decodeURIComponent(part.slice(idx + 1).trim());
          } catch {
            cookieToken = part.slice(idx + 1).trim();
          }
          break;
        }
      }
      const safeTokenEq = (candidate: string | undefined, expected: string): boolean => {
        if (!candidate) return false;
        const a = Buffer.from(candidate, "utf8");
        const b = Buffer.from(expected, "utf8");
        if (a.length !== b.length) return false;
        return crypto.timingSafeEqual(a, b);
      };
      const matched =
        safeTokenEq(bearer, config.authToken) ||
        safeTokenEq(cookieToken, config.authToken);
      if (!matched) {
        return reply.code(401).send({
          error: { code: "UNAUTHORIZED", message: "缺少或無效的 STUDIO_AUTH_TOKEN" },
        });
      }
      // 首次透過 Bearer 驗證通過時自動種入 HttpOnly Cookie，使後續 <img>/<video>/SSE 無需於 URL 曝露 Token
      if (!safeTokenEq(cookieToken, config.authToken)) {
        const fwdProto = String(req.headers["x-forwarded-proto"] || "")
          .toLowerCase()
          .split(",")[0]
          .trim();
        const isHttps = req.protocol === "https" || fwdProto === "https";
        reply.header(
          "Set-Cookie",
          `fsc_auth=${encodeURIComponent(config.authToken)}; Path=/; HttpOnly; SameSite=Lax${
            isHttps ? "; Secure" : ""
          }`
        );
      }
    });
  }

  // 專用工作階段換取端點（Web UI 以 Authorization: Bearer 呼叫後自動由 hook 種入 HttpOnly Cookie，供後續 SSE / <video> / <img> 使用）
  app.post("/api/auth/session", async () => ({
    ok: true,
    authenticated: true,
    authLockEnabled: Boolean(config.authToken),
  }));

  // 統一錯誤格式轉換（StudioError / ZodError / Fastify 原生 4xx / 500 脫敏）
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof StudioError) {
      return reply.code(err.statusCode).send(err.toJSON());
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "參數格式驗證失敗",
          details: { issues: err.issues },
          requestId: String(request.id),
        },
      });
    }
    // 僅預期 Fastify 原生 4xx（例如 malformed JSON 的 FST_ERR_CTP_INVALID_JSON_BODY、415 等）；
    // 若未來第三方套件以 4xx 拋出敏感細節，請改為固定文案而非 err.message。
    const errObj = err && typeof err === "object" ? (err as { statusCode?: unknown; code?: unknown }) : null;
    const errStatus = errObj?.statusCode;
    if (typeof errStatus === "number" && Number.isInteger(errStatus) && errStatus >= 400 && errStatus < 500) {
      app.log.warn({ err, reqId: request.id }, "client request error");
      return reply.code(errStatus).send({
        error: {
          code: typeof errObj?.code === "string" ? errObj.code : "BAD_REQUEST",
          message: sanitizeClientErrorMessage(err, [config.dataDir]),
          requestId: String(request.id),
        },
      });
    }
    app.log.error({ err, reqId: request.id }, "unhandled server error");
    return reply.code(500).send({
      error: {
        code: "INTERNAL_ERROR",
        // 脫敏降噪：隱藏本機絕對路徑與過長子進程輸出，附帶 requestId 供對照伺服器日誌
        message: sanitizeClientErrorMessage(err, [config.dataDir]),
        requestId: String(request.id),
      },
    });
  });

  const eventBus = new StudioEventBus();
  const store = new ProjectStore(config, eventBus);
  await store.init();

  const renoiseAuth = new RenoiseAuthManager(config);
  const renoiseClient = new RenoiseMcpClient(renoiseAuth);

  const replication = new ReplicationService(store);
  const jobRunner = new JobRunner(store, eventBus, renoiseClient);
  const ideaStore = new IdeaStore(store, eventBus);
  const ideaCompiler = new IdeaContextCompiler(store, ideaStore);
  const agentRunManager = new AgentRunManager(store, ideaStore, ideaCompiler, eventBus);
  const productionService = new ProductionService(store, ideaStore, eventBus, renoiseClient);
  const telegramNotifier = new TelegramNotifier(store, eventBus, ideaStore);
  const stopTelegramNotifier = telegramNotifier.start();
  app.addHook("onClose", async () => {
    stopTelegramNotifier();
  });

  const deps = {
    store,
    eventBus,
    replication,
    jobRunner,
    renoiseAuth,
    renoiseClient,
    ideaStore,
    agentRunManager,
    productionService,
    telegramNotifier,
  };
  await registerApiRoutes(app, deps);
  await registerIdeaRoutes(app, { store, ideaStore, agentRunManager });
  await registerProductionRoutes(app, { productionService });
  await registerMcpHttpEndpoint(app, deps);

  // 託管編譯後的前端靜態檔（嚴守防白屏：/assets/* 與靜態副檔名必回真 404，核心入口檔禁快取）
  if (fs.existsSync(config.webDistDir)) {
    await app.register(fastifyStatic, {
      root: config.webDistDir,
      prefix: "/",
      cacheControl: false,
      setHeaders: (reply, filePath) => {
        const base = path.basename(filePath);
        const normalized = filePath.split(path.sep).join("/");
        if (
          base === "index.html" ||
          base === "sw.js" ||
          base === "manifest.webmanifest" ||
          base === "offline.html"
        ) {
          reply.header("Cache-Control", "no-cache, no-store, must-revalidate");
        } else if (normalized.includes("/assets/")) {
          reply.header("Cache-Control", "public, max-age=31536000, immutable");
        }
      },
    });
    app.setNotFoundHandler((req, reply) => {
      const cleanUrl = req.url.split("?")[0];
      const lastSeg = cleanUrl.split("/").pop() || "";
      const hasStaticExt = /\.[a-zA-Z0-9]{1,10}$/.test(lastSeg);
      if (
        cleanUrl.startsWith("/api/") ||
        cleanUrl.startsWith("/mcp") ||
        cleanUrl.startsWith("/assets/") ||
        hasStaticExt
      ) {
        return reply.code(404).send({
          error: { code: "NOT_FOUND", message: `找不到端點或靜態資源：${cleanUrl}` },
        });
      }
      reply.header("Cache-Control", "no-cache, no-store, must-revalidate");
      return reply.sendFile("index.html");
    });
  } else {
    app.get("/", async () => ({
      message: "Free Studio Canvas 後端已啟動，前端尚未編譯（請執行 npm run build:web）",
      health: "/api/health",
      mcp: "/mcp",
    }));
  }

  // 啟動時恢復重啟前未完成的 live 輪詢任務，並清理殘留文字編導任務（標記為 FAILED 不自動重跑）
  void jobRunner.recoverRunningJobs().catch((err) => {
    app.log.error({ err }, "恢復執行中任務時發生錯誤");
  });
  void ideaStore.markInterruptedRunsOnStartup().catch((err) => {
    app.log.error({ err }, "清理重啟殘留想法演變任務時發生錯誤");
  });

  return { app, config, store };
}

// 直接執行入口
const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join("dist", "index.js"));

if (isDirectRun) {
  const bootConfig = loadConfig();
  const isLocalBind = ["127.0.0.1", "localhost", "::1"].includes(
    bootConfig.bindHost.toLowerCase()
  );
  if (!isLocalBind && !bootConfig.authToken && !bootConfig.allowUnauthRemote) {
    console.error(
      "\n[SECURITY BLOCK] Refusing to bind " +
        bootConfig.bindHost +
        " without STUDIO_AUTH_TOKEN." +
        "\n偵測到非本機綁定（BIND_HOST=" +
        bootConfig.bindHost +
        "），但尚未設定 STUDIO_AUTH_TOKEN！" +
        "\nSet a strong STUDIO_AUTH_TOKEN in .env (e.g. `openssl rand -hex 24`) or keep BIND_HOST=127.0.0.1 with Tailscale Serve / Cloudflare Tunnel." +
        "\n若確定處於受控私網且刻意免驗證，請顯式設定 ALLOW_UNAUTH_REMOTE=true。\n"
    );
    process.exit(1);
  }

  createAppServer()
    .then(async ({ app, config }) => {
      await app.listen({ host: config.bindHost, port: config.port });
      app.log.info(
        `Free Studio Canvas 單一服務已啟動：http://${config.bindHost}:${config.port} (MCP: /mcp, Media: ${config.providerMode}, IdeaLLM: ${config.ideaAgentMode}, AuthLock: ${config.authToken ? "ON" : "OFF"})`
      );
    })
    .catch((err) => {
      console.error("啟動 Free Studio Canvas 失敗：", err);
      process.exit(1);
    });
}
