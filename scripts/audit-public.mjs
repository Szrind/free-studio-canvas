#!/usr/bin/env node
/**
 * Free Studio Canvas — Public Release Secret, Privacy & JPEG EXIF Auditor
 * Run before every git push: `npm run audit:public`
 * Exits with code 1 if ANY private IP (Tailscale/RFC1918), private Tailnet host,
 * hardcoded host user path, personal email, leaked API key/token, PEM private key,
 * SSH key filename, JPEG EXIF APP1 block, or forbidden runtime artifact is detected.
 *
 * Optional: maintainers may place private custom blocklist patterns inside a gitignored
 * `.audit-local-rules.json` (format: [{ "label": "...", "pattern": "...", "flags": "i" }]).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const IGNORE_DIRS = new Set([".git", "node_modules", "dist"]);
const FORBIDDEN_FILES = [
  /^\.env$/i,
  /^\.env\.(?!example$).+/i,
  /^\.renoise-oauth\.json$/i,
  /^\.audit-local-rules\.json$/i,
  /\.(pem|key|p12|pfx|tar\.gz)$/i,
];

const SAFE_EMAIL_DOMAIN_RE =
  /@(?:users\.noreply\.github\.com|example\.(?:com|org|net|test)|yourdomain\.com|localhost)$/i;

const FORBIDDEN_PATTERNS = [
  {
    label: "Tailscale / CGNAT private IP (100.64.0.0/10)",
    re: /\b100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}(?!\/\d{1,2})\b/,
  },
  {
    label: "RFC1918 private LAN IP (10/172.16-31/192.168)",
    re: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})(?!\/\d{1,2})\b/,
  },
  {
    label: "Private Tailnet hostname (*.ts.net)",
    re: /\b[a-z0-9-]+\.[a-z0-9-]+\.ts\.net\b/i,
  },
  {
    label: "Hardcoded Windows local drive path",
    re: /\b[A-Za-z]:[\\/](?:Users|Projects|Work|Desktop|Documents|Downloads)\b/i,
  },
  {
    label: "Hardcoded Unix/macOS user home path",
    re: /(?:^|[\s"'`=:(])\/(?:home|Users)\/[A-Za-z0-9._-]+(?:\/|(?=[\s"'`,;)\]}]|$))/,
  },
  {
    label: "Hardcoded /root personal workspace path",
    re: /\/root\/(?:projects|services|\.hermes|agy_workspace)\b/i,
  },
  {
    label: "Possible leaked API key / cloud credential / token",
    re: /\b(sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|ghp_[0-9A-Za-z]{30,}|gho_[0-9A-Za-z]{30,}|xoxb-[0-9A-Za-z-]{20,}|github_pat_[0-9A-Za-z_]{30,}|STUDIO_AUTH_TOKEN=\S{12,}|OPENAI_API_KEY=\S{12,}|OPENROUTER_API_KEY=\S{12,}|VENICE_API_KEY=\S{12,}|LLM_API_KEY=\S{12,}|TELEGRAM_BOT_TOKEN=\d+:[A-Za-z0-9_-]{20,})\b/,
  },
  {
    label: "PEM private key header",
    re: /-----BEGIN (?:ENCRYPTED |RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
  },
  {
    label: "Private SSH key filename",
    re: /\b(id_ed25519|id_rsa)\b/i,
  },
];

const GENERIC_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

// Optionally load maintainer-local custom rules from gitignored `.audit-local-rules.json`
const localRulesPath = path.join(ROOT, ".audit-local-rules.json");
if (fs.existsSync(localRulesPath)) {
  try {
    const raw = JSON.parse(fs.readFileSync(localRulesPath, "utf8"));
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (item && typeof item.label === "string" && typeof item.pattern === "string") {
          FORBIDDEN_PATTERNS.push({
            label: `Local rule: ${item.label}`,
            re: new RegExp(item.pattern, typeof item.flags === "string" ? item.flags : ""),
          });
        }
      }
    }
  } catch (err) {
    console.warn(`[WARN] Could not parse .audit-local-rules.json: ${err.message}`);
  }
}

const TEXT_EXTS = new Set([
  ".ts", ".tsx", ".js", ".mjs", ".cjs", ".json", ".md", ".css", ".html",
  ".yml", ".yaml", ".sh", ".ps1", ".bat", ".txt", ".example", ".webmanifest",
  ".svg", ".xml", ".toml", ".ini", ".conf", ".csv",
]);
const JPEG_EXTS = new Set([".jpg", ".jpeg"]);

/**
 * Zero-dependency JPEG segment parser: checks for APP1 (0xFFE1) segments containing "Exif\0\0".
 */
function jpegHasExifSegment(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return false;
  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) break;
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;
    const marker = buf[offset++];
    // Start of Scan (0xDA) or End of Image (0xD9): metadata segments end here
    if (marker === 0xda || marker === 0xd9) break;
    // Standalone markers without length
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
    if (offset + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) break;
    if (marker === 0xe1 && segLen >= 8) {
      const header = buf.subarray(offset + 2, offset + 8).toString("ascii");
      if (header === "Exif\0\0") return true;
    }
    offset += segLen;
  }
  return false;
}

const findings = [];
let scannedTextFiles = 0;
let scannedJpegFiles = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT, full).replace(/\\/g, "/");

    if (entry.isDirectory()) {
      if (rel === "data" || rel.startsWith("data/")) {
        findings.push(`[FORBIDDEN DIR] ${rel}`);
        continue;
      }
      walk(full);
      continue;
    }

    if (FORBIDDEN_FILES.some((re) => re.test(entry.name))) {
      if (entry.name === ".audit-local-rules.json") continue;
      findings.push(`[FORBIDDEN FILE] ${rel}`);
      continue;
    }

    if (rel === "scripts/audit-public.mjs") continue;

    const ext = path.extname(entry.name).toLowerCase();
    if (JPEG_EXTS.has(ext)) {
      scannedJpegFiles++;
      if (jpegHasExifSegment(full)) {
        findings.push(`[JPEG EXIF METADATA] ${rel} contains an APP1 Exif header (strip metadata before commit)`);
      }
      continue;
    }

    const isText =
      TEXT_EXTS.has(ext) ||
      entry.name === "Dockerfile" ||
      entry.name === "LICENSE" ||
      entry.name === ".gitignore";
    if (!isText) continue;

    // Skip npm lockfile integrity/tarball hashes for prose heuristics (still checked for forbidden filenames)
    if (rel === "package-lock.json") continue;

    scannedTextFiles++;
    const content = fs.readFileSync(full, "utf8");
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      // Mask only explicit documentation placeholder tokens instead of skipping the entire line
      const sanitizedLine = lines[i]
        .replace(/\b(?:your-machine\.your-tailnet|your-host\.tailXXXX)\.ts\.net\b/gi, "<PLACEHOLDER_TS_HOST>")
        .replace(/\/(?:home|Users)\/(?:<[^>\s]+>|youruser\b)/gi, "/<PLACEHOLDER_HOME>")
        .replace(/STUDIO_AUTH_TOKEN=\$\{STUDIO_AUTH_TOKEN:[^}]*\}/g, "<MASKED_TOKEN_ENV_REF>")
        .replace(/STUDIO_AUTH_TOKEN=["']?(?:YOUR_STUDIO_TOKEN|<[^>"'\s]+>)["']?/g, "<MASKED_TOKEN_PLACEHOLDER>")
        .replace(/STUDIO_AUTH_TOKEN=\\r\?\$/g, "<MASKED_TOKEN_REGEX>")
        .replace(/'STUDIO_AUTH_TOKEN='\+[\w$]+/g, "<MASKED_TOKEN_CONCAT>");
      // Allow explicit SSRF negative test literals inside smokeTest.ts
      const isSsrfTestLiteral =
        rel === "server/src/scripts/smokeTest.ts" && /http:\/\/10\.0\.0\.1\/internal\.mp4/.test(lines[i]);

      for (const rule of FORBIDDEN_PATTERNS) {
        if (isSsrfTestLiteral && rule.label.startsWith("RFC1918")) continue;
        if (rule.re.test(sanitizedLine)) {
          findings.push(`[${rule.label}] ${rel}:${i + 1} -> ${lines[i].trim().slice(0, 110)}`);
        }
      }

      // Broad email scan (allow only GitHub noreply & RFC2606/doc placeholder domains)
      const emails = sanitizedLine.match(GENERIC_EMAIL_RE);
      if (emails) {
        for (const email of emails) {
          if (!SAFE_EMAIL_DOMAIN_RE.test(email)) {
            findings.push(`[Personal/unexpected email] ${rel}:${i + 1} -> ${email}`);
          }
        }
      }
    }
  }
}

walk(ROOT);

if (findings.length > 0) {
  console.error(`\n❌ PUBLIC AUDIT FAILED — Found ${findings.length} violation(s):\n`);
  for (const f of findings) console.error("  " + f);
  console.error("\nFix every violation above before committing or pushing to GitHub.\n");
  process.exit(1);
}

console.log(
  `✅ PUBLIC AUDIT PASSED — Scanned ${scannedTextFiles} text files & ${scannedJpegFiles} JPEGs: 0 private IPs/hosts, hardcoded user paths, leaked secrets, unexpected emails, JPEG EXIF headers, or forbidden artifacts.`
);
