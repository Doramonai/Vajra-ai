# syntax=docker/dockerfile:1

# Stage 1: Production-only dependencies (uses package-lock.json + npm ci only)
FROM node:22-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# Stage 2: Full dependency install & production client build (Vite -> dist/)
FROM node:22-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json vite.config.ts index.html server.ts ./
COPY src ./src
COPY public ./public
RUN npm run build

# Stage 3: Minimal production runtime (Node >=22.18 runs server.ts directly)
FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080

COPY --chown=node:node package.json package-lock.json ./
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/server.ts ./server.ts
COPY --from=builder --chown=node:node /app/src ./src
COPY --from=builder --chown=node:node /app/tsconfig.json ./tsconfig.json

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD node -e "const port = process.env.PORT || 8080; fetch('http://127.0.0.1:' + port + '/livez').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1));"

CMD ["node", "server.ts"]
