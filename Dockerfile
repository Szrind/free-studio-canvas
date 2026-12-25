FROM node:22-bookworm-slim

# Install pure-CPU media tools (FFmpeg, FFprobe, yt-dlp) with zero native Node addons
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    python3 \
    curl \
    ca-certificates \
  && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY server/package.json ./server/
COPY web/package.json ./web/

RUN npm install

COPY packages ./packages
COPY server ./server
COPY web ./web
COPY config ./config

RUN npm run build

ENV NODE_ENV=production
ENV BIND_HOST=0.0.0.0
ENV PORT=41730
ENV DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 41730

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:41730/api/health || exit 1

CMD ["node", "server/dist/index.js"]
