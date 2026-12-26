FROM node:22-bookworm-slim

# Pin yt-dlp release version and verify SHA-256 digest for reproducible, supply-chain-safe builds
ARG YTDLP_VERSION=2026.12.12
ARG YTDLP_SHA256=64dc23fcd1838b1c085d20b4e60c63add7d8847f93348f58f28dc91ddf9a07cf

# Install pure-CPU media tools (FFmpeg, FFprobe, pinned yt-dlp) with zero native Node addons
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    python3 \
    curl \
    ca-certificates \
  && curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/yt-dlp" -o /usr/local/bin/yt-dlp \
  && echo "${YTDLP_SHA256}  /usr/local/bin/yt-dlp" | sha256sum -c - \
  && chmod a+rx /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY server/package.json ./server/
COPY web/package.json ./web/

RUN npm ci --no-audit --no-fund

COPY packages ./packages
COPY server ./server
COPY web ./web
COPY config ./config

RUN npm run build \
  && mkdir -p /data \
  && chown -R node:node /app /data

ENV NODE_ENV=production
ENV BIND_HOST=0.0.0.0
ENV PORT=41730
ENV DATA_DIR=/data

USER node

VOLUME ["/data"]
EXPOSE 41730

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:41730/api/health || exit 1

CMD ["node", "server/dist/index.js"]
