# syntax=docker/dockerfile:1
# ==============================================================================
# superRestaurant — Imagen de producción para apps/api (@super-restaurant/api)
# ==============================================================================
# Build desde la raíz del monorepo:
#   docker build -f infra/docker/api.Dockerfile -t super-restaurant-api:local .
#
# Cómo medir el tamaño de la imagen y auditar sus capas:
#   docker images super-restaurant-api:local --format "{{.Repository}}:{{.Tag}}\t{{.Size}}"
#   docker history --human --no-trunc super-restaurant-api:local
#   # Opcional (inspección interactiva por capa):
#   dive super-restaurant-api:local
#
# Seguridad:
#   - No se incorporan secretos, .env ni certificados en ninguna capa.
#   - Las variables (DEPLOYMENT_MODE, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY,
#     DATABASE_URL, DATABASE_CA_CERT_PATH, DATABASE_EXPECTED_HOST, PORT,
#     CORS_ORIGINS, METRICS_TOKEN) se inyectan exclusivamente en tiempo de
#     ejecución y los certificados CA se montan en solo lectura.
# ==============================================================================

FROM node:24-slim AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN npm install -g --no-audit --no-fund pnpm@11.19.0 \
  && npm cache clean --force

WORKDIR /workspace

# ------------------------------------------------------------------------------
# Etapa 1: resolución de dependencias filtrada al grafo de @super-restaurant/api
# ------------------------------------------------------------------------------
FROM base AS deps

# Se copian todos los package.json del workspace para que --frozen-lockfile
# valide el grafo completo de pnpm-lock.yaml, instalando solo @super-restaurant/api...
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/kds/package.json ./apps/kds/package.json
COPY apps/local-host/package.json ./apps/local-host/package.json
COPY apps/mobile/package.json ./apps/mobile/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/config/package.json ./packages/config/package.json
COPY packages/domain/package.json ./packages/domain/package.json
COPY packages/printing/package.json ./packages/printing/package.json
COPY packages/shared-types/package.json ./packages/shared-types/package.json
COPY packages/sync-engine/package.json ./packages/sync-engine/package.json
COPY spikes/adr-010/package.json ./spikes/adr-010/package.json

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm config set store-dir /pnpm/store \
  && pnpm install --frozen-lockfile --filter @super-restaurant/api...

# ------------------------------------------------------------------------------
# Etapa 2: compilación de paquetes de dominio/contratos y apps/api + deploy prod
# ------------------------------------------------------------------------------
FROM deps AS builder

COPY tsconfig.json ./tsconfig.json
COPY packages/config ./packages/config
COPY packages/domain ./packages/domain
COPY packages/shared-types ./packages/shared-types
COPY apps/api ./apps/api

RUN pnpm --filter @super-restaurant/api... build

# Genera un paquete autónomo solo con dependencias de producción y el dist compilado.
# `deploy --legacy` deja los paquetes workspace como symlinks a /workspace/packages/*,
# ruta que no existe en el runner; se sustituyen por copias reales de package.json + dist.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  set -eu; \
  pnpm --filter @super-restaurant/api deploy --prod --legacy /prod/api; \
  rm -rf /prod/api/src /prod/api/tmp /prod/api/dist /prod/api/tsconfig*.json /prod/api/.env*; \
  cp -r /workspace/apps/api/dist /prod/api/dist; \
  for pkg in shared-types domain; do \
    dest="/prod/api/node_modules/@super-restaurant/$pkg"; \
    rm -rf "$dest"; \
    mkdir -p "$dest"; \
    cp "/workspace/packages/$pkg/package.json" "$dest/package.json"; \
    cp -r "/workspace/packages/$pkg/dist" "$dest/dist"; \
  done

# ------------------------------------------------------------------------------
# Etapa 3: runtime mínimo no root (sin pnpm, sin devDependencies, sin fuentes TS)
# ------------------------------------------------------------------------------
FROM node:24-slim AS runner

ENV NODE_ENV=production
ENV PORT=3000

WORKDIR /app

COPY --from=builder --chown=node:node /prod/api /app

USER node

EXPOSE 3000

# Sonda de liveness sobre /health (apps/api/src/app-setup.ts) usando fetch nativo de Node 24
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || '3000') + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

# Equivalente a `pnpm --filter @super-restaurant/api start` con node como PID 1
CMD ["node", "dist/main.js"]
