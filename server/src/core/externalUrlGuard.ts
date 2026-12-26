import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { StudioError } from "@studio/shared";

export interface ResolvedExternalUrl {
  url: string;
  parsed: URL;
  pinnedAddress: string;
  pinnedFamily: 4 | 6;
}

export function isBlockedIpv4(ip: string): boolean {
  const segs = ip.split(".");
  if (segs.length !== 4 || segs.some((s) => !/^\d{1,3}$/.test(s))) {
    return true;
  }
  const parts = segs.map((n) => Number.parseInt(n, 10));
  if (parts.some((n) => n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT / Tailscale)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (RFC5737 TEST-NET-1)
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 (6to4 relay anycast)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmark)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (RFC5737 TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (RFC5737 TEST-NET-3)
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function expandIpv6ToHextets(raw: string): number[] | null {
  let addr = raw.trim().toLowerCase().replace(/^\[|\]$/g, "");
  // Convert trailing embedded IPv4 (e.g., ::ffff:127.0.0.1 or 64:ff9b::169.254.169.254) into two hex hextets
  const lastColon = addr.lastIndexOf(":");
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes(".")) {
    const segs = addr.slice(lastColon + 1).split(".");
    if (segs.length !== 4 || segs.some((s) => !/^\d{1,3}$/.test(s))) {
      return null;
    }
    const v4 = segs.map((n) => Number.parseInt(n, 10));
    if (v4.some((n) => n < 0 || n > 255)) {
      return null;
    }
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;
  const full = [...left, ...Array(Math.max(0, missing)).fill("0"), ...right];
  if (full.length !== 8) return null;
  const nums = full.map((h) => Number.parseInt(h, 16));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return nums;
}

export function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const ipVer = net.isIP(ip);
  if (ipVer === 4) {
    return isBlockedIpv4(ip);
  }
  if (ipVer === 6) {
    const h = expandIpv6ToHextets(ip);
    if (!h) return true;
    const isAllZero = h.every((x) => x === 0);
    const isLoopback = h.slice(0, 7).every((x) => x === 0) && h[7] === 1;
    if (isAllZero || isLoopback) return true; // :: and ::1
    // IPv4-mapped (::ffff:0:0/96) and deprecated IPv4-compatible (::/96)
    const zeroPrefix5 = h.slice(0, 5).every((x) => x === 0);
    if (zeroPrefix5 && (h[5] === 0xffff || h[5] === 0x0000)) {
      const embeddedV4 = `${(h[6] >> 8) & 255}.${h[6] & 255}.${(h[7] >> 8) & 255}.${h[7] & 255}`;
      return isBlockedIpv4(embeddedV4);
    }
    // IPv4-translated / SIIT (::ffff:0:0:0/96)
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0) {
      const embeddedV4 = `${(h[6] >> 8) & 255}.${h[6] & 255}.${(h[7] >> 8) & 255}.${h[7] & 255}`;
      return isBlockedIpv4(embeddedV4);
    }
    // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
    if (h[0] === 0x0064 && h[1] === 0xff9b) {
      if (h[2] === 0x0001) return true;
      if (h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
        const embeddedV4 = `${(h[6] >> 8) & 255}.${h[6] & 255}.${(h[7] >> 8) & 255}.${h[7] & 255}`;
        return isBlockedIpv4(embeddedV4);
      }
    }
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true; // 100::/64 discard
    if (h[0] === 0x2001 && h[1] === 0x0000) return true; // 2001::/32 Teredo tunneling
    if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // 2001:db8::/32 RFC3849 documentation
    if (h[0] === 0x2002) return true; // 2002::/16 6to4 tunneling
    if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((h[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
    if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    return false;
  }
  return true;
}

/**
 * 解析並驗證外部 http/https 網址，回傳已驗證的固定目標 IP（用於防禦 DNS rebinding / TOCTOU）。
 * 所有 A/AAAA 紀錄必須全部通過安全檢查，通過後優先選用 IPv4 以兼顧純 IPv4 主機可用性。
 */
export async function resolveSafeExternalHttpUrl(rawUrl: string): Promise<ResolvedExternalUrl> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new StudioError("VALIDATION_ERROR", `無效的來源影片網址：${rawUrl}`, 400);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new StudioError(
      "VALIDATION_ERROR",
      `僅允許 http:// 或 https:// 公開影片網址，已攔截協定：${parsed.protocol}`,
      400
    );
  }
  const hostname = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname === "metadata.google.internal"
  ) {
    throw new StudioError(
      "VALIDATION_ERROR",
      `拒絕存取本機或內部網域名稱（SSRF 防護）：${hostname}`,
      400
    );
  }
  const ipVer = net.isIP(hostname);
  if (ipVer === 4 || ipVer === 6) {
    if (isBlockedIp(hostname)) {
      throw new StudioError(
        "VALIDATION_ERROR",
        `拒絕存取本機、私有、保留或雲端中繼資料 IP（SSRF 防護）：${hostname}`,
        400
      );
    }
    return {
      url: parsed.toString(),
      parsed,
      pinnedAddress: hostname,
      pinnedFamily: ipVer,
    };
  }
  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dns.lookup(hostname, { all: true });
  } catch {
    throw new StudioError(
      "VALIDATION_ERROR",
      `無法解析來源網址主機名稱：${hostname}`,
      400
    );
  }
  if (!resolved.length || resolved.some((entry) => isBlockedIp(entry.address))) {
    throw new StudioError(
      "VALIDATION_ERROR",
      `來源網址解析至受保護的本機、私有或保留網段，已依 SSRF 防護攔截：${hostname}`,
      400
    );
  }
  const chosen = resolved.find((entry) => entry.family === 4) ?? resolved[0];
  return {
    url: parsed.toString(),
    parsed,
    pinnedAddress: chosen.address,
    pinnedFamily: chosen.family === 6 ? 6 : 4,
  };
}

export async function assertSafeExternalHttpUrl(rawUrl: string): Promise<string> {
  const res = await resolveSafeExternalHttpUrl(rawUrl);
  return res.url;
}

interface ProbeResponse {
  statusCode: number;
  location?: string;
}

/**
 * 透過停用全域連線池（agent: false）＋ 自訂非同步 lookup 綁定已驗證 pinnedAddress 進行單跳 HTTP 探測：
 * - 杜絕 redirect 追蹤期間的 DNS rebinding / TOCTOU 與 Node 22 Keep-Alive 連線池繞過
 * - 內建硬性總時限（防止 Slowloris 慢速標頭無限掛起）與完整 socket/response 錯誤監聽防崩潰
 * - 嚴格依 RFC 6066 僅在非 IP 域名時傳遞 TLS SNI servername，並先剝離 IPv6 方括號
 */
function probeHttpWithPinnedIp(
  resolved: ResolvedExternalUrl,
  method: "HEAD" | "GET",
  timeoutMs = 8_000
): Promise<ProbeResponse> {
  return new Promise<ProbeResponse>((resolve, reject) => {
    const isHttps = resolved.parsed.protocol === "https:";
    const transport = isHttps ? https : http;
    const cleanHost = resolved.parsed.hostname.replace(/^\[|\]$/g, "");
    const port = resolved.parsed.port
      ? Number.parseInt(resolved.parsed.port, 10)
      : isHttps
      ? 443
      : 80;
    const reqPath = `${resolved.parsed.pathname || "/"}${resolved.parsed.search || ""}`;

    const pinnedLookup = (
      _host: string,
      optionsOrCb: unknown,
      maybeCb?: unknown
    ) => {
      const cb = (typeof optionsOrCb === "function" ? optionsOrCb : maybeCb) as
        | ((...args: unknown[]) => void)
        | undefined;
      const opts = typeof optionsOrCb === "object" && optionsOrCb !== null ? optionsOrCb : undefined;
      if (!cb) return;
      process.nextTick(() => {
        if (opts && (opts as { all?: boolean }).all) {
          cb(null, [{ address: resolved.pinnedAddress, family: resolved.pinnedFamily }]);
        } else {
          cb(null, resolved.pinnedAddress, resolved.pinnedFamily);
        }
      });
    };

    const headers: Record<string, string> = {
      Host: resolved.parsed.host,
      Connection: "close",
      "User-Agent": "FreeStudioCanvas/0.1 (SSRF-Safe-Probe)",
    };
    if (method === "GET") {
      headers.Range = "bytes=0-0";
    }

    let settled = false;
    let req: http.ClientRequest | undefined;

    const finishOk = (value: ProbeResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      resolve(value);
    };

    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      req?.destroy();
      reject(err);
    };

    const hardTimer = setTimeout(() => {
      finishErr(new Error("probe_hard_timeout"));
    }, timeoutMs);

    try {
      req = transport.request(
        {
          agent: false,
          protocol: resolved.parsed.protocol,
          hostname: cleanHost,
          port,
          path: reqPath,
          method,
          headers,
          lookup: pinnedLookup as unknown as http.RequestOptions["lookup"],
          ...(isHttps && net.isIP(cleanHost) === 0 ? { servername: cleanHost } : {}),
          timeout: timeoutMs,
        },
        (res) => {
          res.on("error", () => {
            // 忽略毀損回應串流或 req.destroy() 引發的後續 socket/response 錯誤
          });
          const statusCode = res.statusCode ?? 0;
          const rawLoc = res.headers.location;
          const location = Array.isArray(rawLoc) ? rawLoc[0] : rawLoc;
          finishOk({ statusCode, location });
          res.resume();
          req?.destroy();
        }
      );

      req.on("timeout", () => {
        finishErr(new Error("probe_idle_timeout"));
      });
      req.on("error", (err) => {
        finishErr(err instanceof Error ? err : new Error(String(err)));
      });
      req.on("close", () => {
        if (!settled) {
          finishErr(new Error("probe_closed_before_response"));
        }
      });
      req.end();
    } catch (err) {
      finishErr(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

/**
 * 預先以 pinned-IP 手動追蹤 HTTP 3xx 重導向（最多 maxHops 次重導向，預設 5 跳），每一跳均強制通過 SSRF 白名單檢查；
 * 若網路探測異常採 fail-closed 拒絕，避免未驗證網址直接落入 yt-dlp 自動跟隨重導向。
 */
export async function resolveSafeRedirectChain(
  initialUrl: string,
  maxHops = 5
): Promise<string> {
  let current = await resolveSafeExternalHttpUrl(initialUrl);
  for (let hop = 0; hop <= maxHops; hop++) {
    let probe: ProbeResponse;
    try {
      probe = await probeHttpWithPinnedIp(current, "HEAD", 8_000);
      if (probe.statusCode === 405 || probe.statusCode === 501) {
        probe = await probeHttpWithPinnedIp(current, "GET", 8_000);
      }
    } catch {
      throw new StudioError(
        "VALIDATION_ERROR",
        `來源影片網址無法通過安全重導向驗證（連線逾時或主機拒絕連線，已採 fail-closed 防護中止）：${current.parsed.hostname}`,
        400
      );
    }

    if (probe.statusCode >= 300 && probe.statusCode < 400) {
      if (!probe.location) return current.url;
      if (hop === maxHops) {
        throw new StudioError(
          "VALIDATION_ERROR",
          `來源影片網址重導向層數過多（超過 ${maxHops} 跳）`,
          400
        );
      }
      let nextUrl: string;
      try {
        nextUrl = new URL(probe.location, current.url).toString();
      } catch {
        throw new StudioError(
          "VALIDATION_ERROR",
          `來源網址回傳無效重導向位址：${probe.location}`,
          400
        );
      }
      current = await resolveSafeExternalHttpUrl(nextUrl);
      continue;
    }

    return current.url;
  }
  throw new StudioError(
    "VALIDATION_ERROR",
    `來源影片網址重導向層數過多（超過 ${maxHops} 跳）`,
    400
  );
}
