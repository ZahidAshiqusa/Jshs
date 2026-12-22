FROM node:22.14-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    python3 \
    make \
    g++ \
    git \
    ca-certificates \
    curl \
    libstdc++6 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./

# Install dependencies including native prebuilds (node-datachannel WebRTC + sharp)
RUN npm install --legacy-peer-deps && \
    (npm rebuild sharp node-datachannel || true)

COPY . .

# Pre-compile production frontend assets (dist/) during image build so container boot is <1s
RUN npm run build && \
    npm prune --omit=dev --legacy-peer-deps && \
    npm cache clean --force && \
    mkdir -p tmp /app/data/sessions /app/data/vault /app/data/voip_custom_media

ENV NODE_ENV=production
ENV DATA_DIR=/app/data

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT:-3000}/api/health" || exit 1

CMD ["node", "server.js"]
