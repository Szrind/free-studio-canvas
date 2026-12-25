import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import { ZodError } from "zod";
import { StudioError } from "@studio/shared";
import { loadConfig } from "./config.js";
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

export async function createAppServer() {
  const config = loadConfig();
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL || "info",
    },
    bodyLimit: 64 * 1024 * 1024,
  });

  await app.register(cors, {
    origin: config.allowedOrigins.length > 0 ? config.allowedOrigins : true,
  });
  await app.register(multipart, {
    limits: {
      fileSize: Math.max(520, config.maxVideoSizeMb + 20) * 1024 * 1024,
      files: 5,
    },
  });

  // 選配存取密碼鎖（當 STUDIO_AUTH_TOKEN 有值時保護 /api 與 /mcp，並自動簽發 HttpOnly Cookie 讓 <video>/<img>/下載無縫通行）
  if (config.authToken) {
    app.addHook("onRequest", async (req, reply) => {
      if (
        req.url === "/api/health" ||
        req.url.startsWith("/api/renoise/oauth/callback") ||
        (!req.url.startsWith("/api/") && !req.url.startsWith("/mcp"))
      ) {
        return;
      }
      const authHeader = req.headers.authorization || "";
      const tokenFromQuery = (req.query as Record<string, string> | undefined)?.token;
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
        safeTokenEq(tokenFromQuery, config.authToken) ||
        safeTokenEq(cookieToken, config.authToken);
      if (!matched) {
        return reply.code(401).send({
          error: { code: "UNAUTHORIZED", message: "缺少或無效的 STUDIO_AUTH_TOKEN" },
        });
      }
      // 首次透過 Bearer 或 ?token= 驗證通過時自動種入 HttpOnly Cookie，使後續 <img>/<video>/SSE 無需曝露 Token
      if (!safeTokenEq(cookieToken, config.authToken)) {
        const isHttps =
          req.protocol === "https" ||
          String(req.headers["x-forwarded-proto"] || "").includes("https");
        reply.header(
          "Set-Cookie",
          `fsc_auth=${encodeURIComponent(config.authToken)}; Path=/; HttpOnly; SameSite=Lax${
            isHttps ? "; Secure" : ""
          }`
        );
      }
    });
  }

  // 統一錯誤格式轉換（StudioError / ZodError）
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof StudioError) {
      return reply.code(err.statusCode).send(err.toJSON());
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "參數格式驗證失敗",
          details: { issues: err.issues },
        },
      });
    }
    app.log.error(err);
    return reply.code(500).send({
      error: {
        code: "INTERNAL_ERROR",
        message: err instanceof Error ? err.message : "伺服器未預期錯誤",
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
  const telegramNotifier = new TelegramNotifier(store, eventBus);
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
      setHeaders: (res, filePath) => {
        const base = path.basename(filePath);
        const normalized = filePath.split(path.sep).join("/");
        if (
          base === "index.html" ||
          base === "sw.js" ||
          base === "manifest.webmanifest" ||
          base === "offline.html"
        ) {
          res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
        } else if (normalized.includes("/assets/")) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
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
  createAppServer()
    .then(async ({ app, config }) => {
      const isLocalBind = ["127.0.0.1", "localhost", "::1"].includes(
        config.bindHost.toLowerCase()
      );
      if (!isLocalBind && !config.authToken && !config.allowUnauthRemote) {
        console.error(
          "\n[SECURITY BLOCK] BIND_HOST=" +
            config.bindHost +
            " 偵測到非本機綁定，但尚未設定 STUDIO_AUTH_TOKEN！" +
            "\n為了防止他人盜刷您的 API 額度，請先於 .env 設定高強度 STUDIO_AUTH_TOKEN（或改用 BIND_HOST=127.0.0.1 搭配 Tailscale / Cloudflare Tunnel）。" +
            "\n若確定處於受控私網且刻意免驗證，請顯式設定 ALLOW_UNAUTH_REMOTE=true。\n"
        );
        process.exit(1);
      }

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
