#!/usr/bin/env bash
set -euo pipefail

echo "============================================================"
echo "  Free Studio Canvas — Universal Self-Hosted Installer"
echo "============================================================"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js >= 20 is required. Please install Node.js 20+ (https://nodejs.org/) or use Docker Compose."
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "[ERROR] Detected Node $(node -v). Free Studio Canvas requires Node >= 20."
  exit 1
fi

HAS_FFMPEG=0
if command -v ffmpeg >/dev/null 2>&1; then
  HAS_FFMPEG=1
fi

echo "[1/4] Checking tools..."
echo "  - Node:    $(node -v)"
echo "  - npm:     $(npm -v)"
if [ "$HAS_FFMPEG" -eq 1 ]; then
  echo "  - ffmpeg:  $(command -v ffmpeg)"
else
  echo "  - ffmpeg:  MISSING (install ffmpeg to unlock video replication & zero-cost MP4 episode assembly)"
fi
echo "  - yt-dlp:  $(command -v yt-dlp || echo 'OPTIONAL (install yt-dlp for URL video analysis)')"

GENERATED_TOKEN=""
if [ ! -f ".env" ]; then
  echo "[2/4] Creating .env from .env.example (zero-cost MOCK mode by default)..."
  cp .env.example .env
  GENERATED_TOKEN="$(node -e "
    const fs = require('node:fs');
    const crypto = require('node:crypto');
    const tok = crypto.randomBytes(24).toString('hex');
    const raw = fs.readFileSync('.env', 'utf8');
    const next = raw.replace(/^STUDIO_AUTH_TOKEN=\r?$/m, 'STUDIO_AUTH_TOKEN=' + tok);
    fs.writeFileSync('.env', next, 'utf8');
    process.stdout.write(tok);
  ")"
  chmod 600 .env 2>/dev/null || true
  echo "  -> Generated random STUDIO_AUTH_TOKEN inside .env"
else
  echo "[2/4] Existing .env preserved."
fi

echo "[3/4] Installing dependencies and building shared / server / web..."
npm install
npm run build

if [ "$HAS_FFMPEG" -eq 1 ]; then
  echo "[4/4] Running 19-item zero-cost E2E smoke test..."
  npm run smoke-test
else
  echo "[4/4] Skipping FFmpeg-dependent smoke test because ffmpeg is not installed."
  echo "      Install ffmpeg later and run 'npm run smoke-test' to verify full media pipeline."
fi

echo ""
echo "============================================================"
echo "  Free Studio Canvas is built and ready!"
echo "  Start now:  npm start"
echo "  Local URL:  http://127.0.0.1:41730"
echo "  MCP URL:    http://127.0.0.1:41730/mcp"
if [ -n "$GENERATED_TOKEN" ]; then
  echo ""
  echo "  [IMPORTANT] Your auto-generated STUDIO_AUTH_TOKEN is saved in .env."
  echo "  Copy it from .env to unlock the Web UI and configure your MCP client."
fi
echo "============================================================"
