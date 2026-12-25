#!/usr/bin/env node
/**
 * Free Studio Canvas — Public Release Secret & Privacy Auditor
 * Run before every git push: `npm run audit:public`
 * Exits with code 1 if ANY private Tailnet IP/host, hardcoded host path, personal email,
 * leaked API key/token, SSH key filename, or forbidden runtime artifact is detected.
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

const FORBIDDEN_PATTERNS = [
  {
    label: "Tailscale / CGNAT private IP (100.64.0.0/10)",
    re: /\b100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/,
  },
  {
    label: "Private Tailnet hostname (*.ts.net)",
    re: /\b[a-z0-9-]+\.[a-z0-9-]+\.ts\.net\b/i,
  },
  {
    label: "Hardcoded Windows local drive path",
    re: /\b[A-Za-z]:\\(?:Users|Projects|Work|Desktop|Documents|Downloads)\b/i,
  },
  {
    label: "Hardcoded /root personal workspace path",
    re: /\/root\/(?:projects|services|\.hermes|agy_workspace)\b/i,
  },
  {
    label: "Personal email address",
    re: /\b[A-Za-z0-9._%+-]+@(?:gmail|qq|163|126|icloud|outlook|hotmail|yahoo)\.com\b/i,
  },
  {
    label: "Possible leaked API key / token",
    re: /\b(sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|ghp_[0-9A-Za-z]{30,}|github_pat_[0-9A-Za-z_]{30,}|VENICE_API_KEY=\S{12,}|LLM_API_KEY=\S{12,}|TELEGRAM_BOT_TOKEN=\d+:[A-Za-z0-9_-]{20,})\b/,
  },
  {
    label: "Private SSH key filename",
    re: /\b(id_ed25519|id_rsa)\b/i,
  },
];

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
]);

const findings = [];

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
      // Allow gitignored local rules file to exist locally without failing if ignored by git,
      // but never allow it to be committed; flag .env / oauth / keys strictly.
      if (entry.name === ".audit-local-rules.json") continue;
      findings.push(`[FORBIDDEN FILE] ${rel}`);
      continue;
    }

    if (rel === "scripts/audit-public.mjs") continue;

    const ext = path.extname(entry.name).toLowerCase();
    const isText =
      TEXT_EXTS.has(ext) ||
      entry.name === "Dockerfile" ||
      entry.name === "LICENSE" ||
      entry.name === ".gitignore";
    if (!isText) continue;

    const content = fs.readFileSync(full, "utf8");
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      // Skip explicit documentation placeholder examples (e.g., your-host.tailXXXX.ts.net)
      if (/(?:your-machine\.your-tailnet|your-host\.tailXXXX)\.ts\.net/i.test(lines[i])) continue;
      for (const rule of FORBIDDEN_PATTERNS) {
        if (rule.re.test(lines[i])) {
          findings.push(`[${rule.label}] ${rel}:${i + 1} -> ${lines[i].trim().slice(0, 110)}`);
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
  "✅ PUBLIC AUDIT PASSED — 0 private Tailnet IPs/hosts, secrets, personal emails, hardcoded host paths, or forbidden artifacts."
);
