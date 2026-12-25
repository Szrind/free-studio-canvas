import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { StudioError } from "@studio/shared";
import type { AppConfig } from "../config.js";

export interface RenoiseOAuthDiscovery {
  resource: string;
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string;
  scopesSupported: string[];
}

interface RegisteredClientRecord {
  clientId: string;
  redirectUri: string;
  mcpUrl: string;
  registeredAt: string;
}

interface StoredRenoiseAuth {
  schemaVersion: string;
  mcpUrl: string;
  accessToken?: string;
  refreshToken?: string;
  tokenType?: string;
  scope?: string;
  expiresAt?: string;
  connectedAt?: string;
  clientsByKey: Record<string, RegisteredClientRecord>;
}

interface PendingOAuthSession {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  mcpUrl: string;
  tokenEndpoint: string;
  resource: string;
  createdAtMs: number;
}

export interface RenoiseAuthStatus {
  connected: boolean;
  expired: boolean;
  authMethod: "oauth" | "api_key" | "none";
  mcpUrl: string;
  connectedAt?: string;
  expiresAt?: string;
  scope?: string;
}

const ALLOWED_RENOISE_MCP_URLS = [
  "https://renoise.tv/api/public/mcp",
  "https://renoise.ai/api/public/mcp",
] as const;

export function normalizeRenoiseMcpUrl(raw?: string): string {
  const cleaned = (raw || "").trim().replace(/\/+$/, "");
  if (cleaned === "https://renoise.ai/api/public/mcp") return cleaned;
  return "https://renoise.tv/api/public/mcp";
}

function sha256Base64Url(input: string): string {
  return crypto.createHash("sha256").update(input).digest("base64url");
}

/**
 * Renoise 官方 MCP OAuth 2.1 認證管理器（獨立隔離於 Studio Canvas 目錄，不動 Hermes 設定）
 * 支援 RFC 9728 / RFC 8414 自動探測、RFC 7591 動態註冊、PKCE S256 與 0600 本機憑證落地。
 */
export class RenoiseAuthManager {
  private cached: StoredRenoiseAuth | null = null;
  private readonly pending = new Map<string, PendingOAuthSession>();

  constructor(private readonly config: AppConfig) {}

  private defaultMcpUrl(): string {
    // 優先採用 .env 的 RENOISE_MCP_URL，預設使用官方 renoise.tv MCP 端點
    return normalizeRenoiseMcpUrl(this.config.renoiseMcpUrl);
  }

  async load(): Promise<StoredRenoiseAuth> {
    if (this.cached) return this.cached;
    try {
      const raw = await fsp.readFile(this.config.renoiseAuthFilePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredRenoiseAuth>;
      this.cached = {
        schemaVersion: parsed.schemaVersion || "1.0.0",
        mcpUrl: normalizeRenoiseMcpUrl(parsed.mcpUrl || this.defaultMcpUrl()),
        accessToken: parsed.accessToken,
        refreshToken: parsed.refreshToken,
        tokenType: parsed.tokenType,
        scope: parsed.scope,
        expiresAt: parsed.expiresAt,
        connectedAt: parsed.connectedAt,
        clientsByKey: parsed.clientsByKey || {},
      };
    } catch {
      this.cached = {
        schemaVersion: "1.0.0",
        mcpUrl: this.defaultMcpUrl(),
        clientsByKey: {},
      };
    }
    return this.cached;
  }

  private async save(next: StoredRenoiseAuth): Promise<void> {
    this.cached = next;
    const filePath = this.config.renoiseAuthFilePath;
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${crypto.randomUUID().slice(0, 6)}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(next, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    await fsp.rename(tmp, filePath);
    await fsp.chmod(filePath, 0o600).catch(() => undefined);
  }

  async getStatus(): Promise<RenoiseAuthStatus> {
    const data = await this.load();
    if (data.accessToken) {
      const expired = Boolean(
        data.expiresAt && Date.now() >= Date.parse(data.expiresAt) - 30_000
      );
      return {
        connected: !expired,
        expired,
        authMethod: "oauth",
        mcpUrl: data.mcpUrl,
        connectedAt: data.connectedAt,
        expiresAt: data.expiresAt,
        scope: data.scope,
      };
    }
    if (this.config.renoiseApiKey) {
      return {
        connected: true,
        expired: false,
        authMethod: "api_key",
        mcpUrl: normalizeRenoiseMcpUrl(this.config.renoiseMcpUrl),
      };
    }
    return {
      connected: false,
      expired: false,
      authMethod: "none",
      mcpUrl: data.mcpUrl,
    };
  }

  async isConnectedSyncFallback(): Promise<boolean> {
    const st = await this.getStatus();
    return st.connected;
  }

  async getActiveMcpUrl(): Promise<string> {
    const data = await this.load();
    return data.mcpUrl || this.defaultMcpUrl();
  }

  async getAccessToken(): Promise<string> {
    const data = await this.load();
    if (data.accessToken) {
      const expired = Boolean(
        data.expiresAt && Date.now() >= Date.parse(data.expiresAt) - 30_000
      );
      if (!expired) {
        return data.accessToken;
      }
      if (data.refreshToken) {
        const refreshed = await this.tryRefreshToken(data);
        if (refreshed) return refreshed;
      }
      throw new StudioError(
        "UNAUTHORIZED",
        "Renoise OAuth 授權已過期，請在畫布上方點「連結 Renoise」重新授權登入。",
        401
      );
    }
    if (this.config.renoiseApiKey) {
      return this.config.renoiseApiKey;
    }
    throw new StudioError(
      "UNAUTHORIZED",
      "尚未連結 Renoise 帳號，請先在畫布上方點「連結 Renoise」完成官方一鍵授權。",
      401
    );
  }

  private async tryRefreshToken(data: StoredRenoiseAuth): Promise<string | null> {
    if (!data.refreshToken) return null;
    try {
      const discovery = await this.discoverOAuth(data.mcpUrl);
      const client = Object.values(data.clientsByKey).find((c) => c.mcpUrl === data.mcpUrl);
      const body = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: data.refreshToken,
        resource: discovery.resource,
        ...(client ? { client_id: client.clientId } : {}),
      });
      const res = await fetch(discovery.tokenEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        token_type?: string;
        scope?: string;
      };
      if (!json.access_token) return null;
      const next: StoredRenoiseAuth = {
        ...data,
        accessToken: json.access_token,
        refreshToken: json.refresh_token || data.refreshToken,
        tokenType: json.token_type || data.tokenType || "Bearer",
        scope: json.scope || data.scope,
        expiresAt: json.expires_in
          ? new Date(Date.now() + json.expires_in * 1000).toISOString()
          : data.expiresAt,
        connectedAt: new Date().toISOString(),
      };
      await this.save(next);
      return json.access_token;
    } catch {
      return null;
    }
  }

  async discoverOAuth(mcpUrlInput?: string): Promise<RenoiseOAuthDiscovery> {
    const mcpUrl = normalizeRenoiseMcpUrl(mcpUrlInput || (await this.getActiveMcpUrl()));
    const prmUrl = `${mcpUrl}/.well-known/oauth-protected-resource`;
    const prmRes = await fetch(prmUrl);
    if (!prmRes.ok) {
      throw new StudioError(
        "PROVIDER_ERROR",
        `無法讀取 Renoise OAuth 資源探測檔 (${prmRes.status})：${prmUrl}`,
        502
      );
    }
    const prm = (await prmRes.json()) as {
      resource?: string;
      authorization_servers?: string[];
      scopes_supported?: string[];
    };

    const authServer = (prm.authorization_servers?.[0] || "").replace(/\/+$/, "");
    if (!authServer) {
      throw new StudioError("PROVIDER_ERROR", "Renoise 未回傳有效的 authorization_servers", 502);
    }

    const asRes = await fetch(`${authServer}/.well-known/oauth-authorization-server`);
    if (!asRes.ok) {
      throw new StudioError(
        "PROVIDER_ERROR",
        `無法讀取 Renoise OAuth 伺服器設定 (${asRes.status})`,
        502
      );
    }
    const asMeta = (await asRes.json()) as {
      issuer?: string;
      authorization_endpoint?: string;
      token_endpoint?: string;
      registration_endpoint?: string;
      scopes_supported?: string[];
    };

    if (!asMeta.authorization_endpoint || !asMeta.token_endpoint || !asMeta.registration_endpoint) {
      throw new StudioError("PROVIDER_ERROR", "Renoise OAuth 伺服器缺少必要端點資訊", 502);
    }

    return {
      resource: prm.resource || mcpUrl,
      issuer: asMeta.issuer || authServer,
      authorizationEndpoint: asMeta.authorization_endpoint,
      tokenEndpoint: asMeta.token_endpoint,
      registrationEndpoint: asMeta.registration_endpoint,
      scopesSupported: asMeta.scopes_supported || prm.scopes_supported || ["renoise"],
    };
  }

  private prunePending(): void {
    const cutoff = Date.now() - 15 * 60 * 1000;
    for (const [k, v] of this.pending.entries()) {
      if (v.createdAtMs < cutoff) this.pending.delete(k);
    }
  }

  /**
   * 啟動官方 OAuth 2.1 PKCE 流程，回傳 Renoise 登入授權頁網址
   */
  async beginAuthorization(
    originInput: string,
    preferredMcpUrl?: string
  ): Promise<{ authorizeUrl: string; redirectUri: string; mcpUrl: string; state: string }> {
    this.prunePending();
    const cleanOrigin = originInput.trim().replace(/\/+$/, "");
    if (!/^https?:\/\/[^/\s]+$/i.test(cleanOrigin)) {
      throw new StudioError("VALIDATION_ERROR", `無效的回呼來源網址：${originInput}`, 400);
    }

    const mcpUrl = normalizeRenoiseMcpUrl(preferredMcpUrl || (await this.getActiveMcpUrl()));
    if (!ALLOWED_RENOISE_MCP_URLS.includes(mcpUrl as (typeof ALLOWED_RENOISE_MCP_URLS)[number])) {
      throw new StudioError("VALIDATION_ERROR", `不支援的 Renoise 端點：${mcpUrl}`, 400);
    }

    const redirectUri = `${cleanOrigin}/api/renoise/oauth/callback`;
    const discovery = await this.discoverOAuth(mcpUrl);
    const stored = await this.load();
    const clientKey = `${mcpUrl}::${redirectUri}`;

    let clientRecord = stored.clientsByKey[clientKey];
    if (!clientRecord) {
      const regRes = await fetch(discovery.registrationEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Studio Canvas",
          redirect_uris: [redirectUri],
          grant_types: ["authorization_code"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
          scope: discovery.scopesSupported.join(" ") || "renoise",
        }),
      });
      const regText = await regRes.text();
      if (!regRes.ok) {
        throw new StudioError(
          "PROVIDER_ERROR",
          `Renoise OAuth 動態註冊失敗 (${regRes.status})：${regText.slice(0, 300)}`,
          502
        );
      }
      const regJson = JSON.parse(regText) as { client_id?: string };
      if (!regJson.client_id) {
        throw new StudioError("PROVIDER_ERROR", "Renoise OAuth 註冊未回傳 client_id", 502);
      }
      clientRecord = {
        clientId: regJson.client_id,
        redirectUri,
        mcpUrl,
        registeredAt: new Date().toISOString(),
      };
      await this.save({
        ...stored,
        mcpUrl,
        clientsByKey: {
          ...stored.clientsByKey,
          [clientKey]: clientRecord,
        },
      });
    }

    const state = crypto.randomBytes(24).toString("base64url");
    const codeVerifier = crypto.randomBytes(32).toString("base64url");
    const codeChallenge = sha256Base64Url(codeVerifier);

    this.pending.set(state, {
      state,
      codeVerifier,
      redirectUri,
      clientId: clientRecord.clientId,
      mcpUrl,
      tokenEndpoint: discovery.tokenEndpoint,
      resource: discovery.resource,
      createdAtMs: Date.now(),
    });

    const url = new URL(discovery.authorizationEndpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientRecord.clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", discovery.scopesSupported.join(" ") || "renoise");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("resource", discovery.resource);

    return {
      authorizeUrl: url.toString(),
      redirectUri,
      mcpUrl,
      state,
    };
  }

  /**
   * 處理 Renoise 官方授權回呼，以 PKCE code_verifier 換取 access_token 並安全落地
   */
  async handleCallback(params: {
    code?: string;
    state?: string;
    error?: string;
    errorDescription?: string;
  }): Promise<{ mcpUrl: string; expiresAt?: string }> {
    this.prunePending();
    if (params.error) {
      throw new StudioError(
        "UNAUTHORIZED",
        `Renoise 拒絕或取消授權：${params.errorDescription || params.error}`,
        401
      );
    }
    if (!params.code || !params.state) {
      throw new StudioError("VALIDATION_ERROR", "缺少授權碼 (code) 或驗證狀態 (state)", 400);
    }

    const session = this.pending.get(params.state);
    if (!session) {
      throw new StudioError(
        "VALIDATION_ERROR",
        "授權階段已過期或重複提交，請回到畫布重新點一次「連結 Renoise」。",
        400
      );
    }
    this.pending.delete(params.state);

    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: session.redirectUri,
      client_id: session.clientId,
      code_verifier: session.codeVerifier,
      resource: session.resource,
    });

    const tokenRes = await fetch(session.tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const tokenText = await tokenRes.text();
    if (!tokenRes.ok) {
      throw new StudioError(
        "PROVIDER_ERROR",
        `向 Renoise 交換憑證失敗 (${tokenRes.status})：${tokenText.slice(0, 300)}`,
        502
      );
    }

    const tokenJson = JSON.parse(tokenText) as {
      access_token?: string;
      refresh_token?: string;
      token_type?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!tokenJson.access_token) {
      throw new StudioError("PROVIDER_ERROR", "Renoise 憑證端點未回傳 access_token", 502);
    }

    const stored = await this.load();
    const expiresAt = tokenJson.expires_in
      ? new Date(Date.now() + tokenJson.expires_in * 1000).toISOString()
      : undefined;

    await this.save({
      ...stored,
      mcpUrl: session.mcpUrl,
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token,
      tokenType: tokenJson.token_type || "Bearer",
      scope: tokenJson.scope || "renoise",
      expiresAt,
      connectedAt: new Date().toISOString(),
    });

    return { mcpUrl: session.mcpUrl, expiresAt };
  }

  async markTokenInvalid(): Promise<void> {
    const stored = await this.load();
    await this.save({
      ...stored,
      accessToken: undefined,
      refreshToken: undefined,
      expiresAt: undefined,
      connectedAt: undefined,
    });
  }

  async disconnect(): Promise<void> {
    await this.markTokenInvalid();
  }
}
