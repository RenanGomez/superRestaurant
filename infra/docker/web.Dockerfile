# syntax=docker/dockerfile:1
# ==============================================================================
# superRestaurant — Imagen de producción para apps/web (@super-restaurant/web)
# ==============================================================================
# Build desde la raíz del monorepo:
#   docker build -f infra/docker/web.Dockerfile -t super-restaurant-web:local .
#
# Cómo medir el tamaño de la imagen y auditar sus capas:
#   docker images super-restaurant-web:local --format "{{.Repository}}:{{.Tag}}\t{{.Size}}"
#   docker history --human --no-trunc super-restaurant-web:local
#   # Opcional (inspección interactiva por capa):
#   dive super-restaurant-web:local
#
# Notas de arquitectura y seguridad:
#   - apps/web lee SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, API_BASE_URL,
#     WEB_ORIGIN y RECEIPT_COOKIE_SECRET de forma diferida en runtime (src/env.ts).
#     No usa variables NEXT_PUBLIC_* ni incrusta secretos en el build.
#   - Respeta el contrato actual `next build` / `next start` de apps/web sin
#     alterar next.config.ts (si en el futuro se habilita `output: "standalone"`,
#     se puede sustituir /prod/web por .next/standalone + .next/static + public).
# ==============================================================================

FROM node:24-slim AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV NEXT_TELEMETRY_DISABLED=1

RUN npm install -g --no-audit --no-fund pnpm@11.19.0 \
  && npm cache clean --force

WORKDIR /workspace

# ------------------------------------------------------------------------------
# Etapa 1: resolución de dependencias filtrada al grafo de @super-restaurant/web
# ------------------------------------------------------------------------------
FROM base AS deps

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
  && pnpm install --frozen-lockfile --filter @super-restaurant/web...

# ------------------------------------------------------------------------------
# Etapa 2: compilación de paquetes compartidos y Next.js + deploy de producción
# ------------------------------------------------------------------------------
FROM deps AS builder

COPY tsconfig.json ./tsconfig.json
COPY packages/config ./packages/config
COPY packages/shared-types ./packages/shared-types
COPY packages/sync-engine ./packages/sync-engine
COPY apps/web ./apps/web

RUN pnpm --filter @super-restaurant/web... build

# Prepara /prod/web con node_modules de producción, public, next.config.ts y .next (sin caché)
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm --filter @super-restaurant/web deploy --prod --legacy /prod/web \
  && rm -rf /prod/web/src /prod/web/e2e /prod/web/test /prod/web/playwright \
    /prod/web/*.config.* /prod/web/tsconfig*.json /prod/web/next-env.d.ts \
    /prod/web/.next /prod/web/.env* \
  && cp /workspace/apps/web/next.config.ts /prod/web/next.config.ts \
  && cp -r /workspace/apps/web/.next /prod/web/.next \
  && rm -rf /prod/web/.next/cache

# ------------------------------------------------------------------------------
# Etapa 3: runtime mínimo no root
# ------------------------------------------------------------------------------
FROM node:24-slim AS runner

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

WORKDIR /app

COPY --from=builder --chown=node:node /prod/web /app

USER node

EXPOSE 3000

# /manifest.webmanifest es servida directamente por Next.js sin llamadas externas a Supabase/API
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || '3000') + '/manifest.webmanifest').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

# Equivalente a `next start` respetando HOSTNAME y PORT con node como PID 1
CMD ["node", "./node_modules/next/dist/bin/next", "start"]
