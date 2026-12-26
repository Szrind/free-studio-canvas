import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..", "..");

// 優先載入專案根目錄 .env（不影響系統既有設定檔）
dotenv.config({ path: path.join(REPO_ROOT, ".env") });

function parseIntEnv(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export interface AppConfig {
  bindHost: string;
  port: number;
  authToken: string;
  allowUnauthRemote: boolean;
  /** 僅在服務位於信任的反向代理之後時為 true；為 false 時只採信來自本機 (loopback) 的 X-Forwarded-Host */
  trustProxy: boolean;
  allowedOrigins: string[];
  publicBaseUrl: string;
  dataDir: string;
  presetsPath: string;
  templatesPath: string;
  stylesPath: string;
  webDistDir: string;
  allowedImportRoots: string[];
  ffmpegPath: string;
  ffprobePath: string;
  ytdlpPath: string;
  maxVideoDurationSec: number;
  maxVideoSizeMb: number;
  veniceApiKey: string;
  veniceBaseUrl: string;
  renoiseApiKey: string;
  renoiseMcpUrl: string;
  renoiseAuthFilePath: string;
  providerMode: "mock" | "live";
  // 想法演變文字編導引擎（預設通用 OpenAI-Compatible API；選配本機 CLI Agent）
  ideaAgentMode: "mock" | "live";
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  llmEngineLabel: string;
  skillsHubDir: string;
  hermesBin: string;
  agyBin: string;
  hermesDefaultModel: string;
  agyDefaultModel: string;
  cliHttpProxyUrl: string;
  cliSocksProxyUrl: string;
  // 原生手機通知（零 LLM，支援標準 Telegram Bot API 或通用 Webhook）
  telegramBotToken: string;
  telegramChatId: string;
  notifyWebhookUrl: string;
}

export function loadConfig(): AppConfig {
  const port = parseIntEnv("PORT", 41730);
  const dataDir = path.resolve(
    process.env.DATA_DIR || path.join(REPO_ROOT, "data")
  );
  const presetsPath = path.resolve(
    process.env.PRESETS_PATH || path.join(REPO_ROOT, "config", "presets.json")
  );
  const templatesPath = path.resolve(
    process.env.TEMPLATES_PATH || path.join(REPO_ROOT, "config", "templates.json")
  );
  const stylesPath = path.resolve(
    process.env.STYLES_PATH || path.join(REPO_ROOT, "config", "styles.json")
  );
  const webDistDir = path.resolve(
    process.env.WEB_DIST_DIR || path.join(REPO_ROOT, "web", "dist")
  );

  const rawRoots = process.env.ALLOWED_IMPORT_ROOTS || dataDir;
  const allowedImportRoots = rawRoots
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => path.resolve(s));

  if (!allowedImportRoots.includes(dataDir)) {
    allowedImportRoots.push(dataDir);
  }

  const allowedOrigins = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  // 開箱預設皆為零扣費 MOCK 模式，確保任何使用者都能免 API Key 立刻試玩全流程
  const providerMode = process.env.PROVIDER_MODE === "live" ? "live" : "mock";
  const ideaAgentMode = process.env.IDEA_AGENT_MODE === "live" ? "live" : "mock";

  return {
    bindHost: (process.env.BIND_HOST || "127.0.0.1").trim(),
    port,
    authToken: (process.env.STUDIO_AUTH_TOKEN || "").trim(),
    allowUnauthRemote: process.env.ALLOW_UNAUTH_REMOTE === "true",
    trustProxy: process.env.TRUST_PROXY === "true",
    allowedOrigins,
    publicBaseUrl: (
      process.env.PUBLIC_BASE_URL || `http://127.0.0.1:${port}`
    )
      .trim()
      .replace(/\/+$/, ""),
    dataDir,
    presetsPath,
    templatesPath,
    stylesPath,
    webDistDir,
    allowedImportRoots,
    ffmpegPath: process.env.FFMPEG_PATH || "ffmpeg",
    ffprobePath: process.env.FFPROBE_PATH || "ffprobe",
    ytdlpPath: process.env.YTDLP_PATH || "yt-dlp",
    maxVideoDurationSec: parseIntEnv("MAX_VIDEO_DURATION_SEC", 900),
    maxVideoSizeMb: parseIntEnv("MAX_VIDEO_SIZE_MB", 500),
    veniceApiKey: (process.env.VENICE_API_KEY || "").trim(),
    veniceBaseUrl: (
      process.env.VENICE_BASE_URL || "https://api.venice.ai/api/v1"
    ).replace(/\/+$/, ""),
    renoiseApiKey: (process.env.RENOISE_API_KEY || "").trim(),
    renoiseMcpUrl: (
      process.env.RENOISE_MCP_URL || "https://renoise.tv/api/public/mcp"
    ).trim(),
    renoiseAuthFilePath: path.resolve(
      process.env.RENOISE_AUTH_FILE || path.join(REPO_ROOT, ".renoise-oauth.json")
    ),
    providerMode,
    ideaAgentMode,
    llmBaseUrl: (process.env.LLM_BASE_URL || "https://api.openai.com/v1")
      .trim()
      .replace(/\/+$/, ""),
    llmApiKey: (process.env.LLM_API_KEY || "").trim(),
    llmModel: (process.env.LLM_MODEL || "gpt-4o-mini").trim(),
    llmEngineLabel: (process.env.LLM_ENGINE_LABEL || "OpenAI-Compatible LLM").trim(),
    skillsHubDir: (process.env.STUDIO_SKILLS_HUB_DIR || "").trim(),
    hermesBin: (process.env.HERMES_BIN || "").trim(),
    agyBin: (process.env.AGY_BIN || "").trim(),
    hermesDefaultModel: (process.env.HERMES_DEFAULT_MODEL || "default").trim(),
    agyDefaultModel: (process.env.AGY_DEFAULT_MODEL || "default").trim(),
    cliHttpProxyUrl: (process.env.CLI_HTTP_PROXY_URL || "").trim(),
    cliSocksProxyUrl: (process.env.CLI_SOCKS_PROXY_URL || "").trim(),
    telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN || "").trim(),
    telegramChatId: (process.env.TELEGRAM_CHAT_ID || "").trim(),
    notifyWebhookUrl: (process.env.NOTIFY_WEBHOOK_URL || "").trim(),
  };
}
