FROM node:22-bookworm-slim AS development
# ffmpeg encodes illustrations and reads camera colors; tesseract reads camera text.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core tesseract-ocr \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
# The agent reference tool reads approved files from docs/, src/ and public/ at run time.
COPY . .
# A new Compose volume inherits the non-root app user ownership at this mount.
RUN install -d -m 0700 -o node -g node /var/lib/regardless-agents
ENV NODE_ENV=development
USER node
CMD ["sh", "-c", "node scripts/docker-start.mjs --init-only && exec node --import tsx --watch src/server/main.ts"]

FROM development AS production
USER root
RUN npm run build && npm prune --omit=dev
ENV NODE_ENV=production
USER node
CMD ["node", "scripts/docker-start.mjs"]
