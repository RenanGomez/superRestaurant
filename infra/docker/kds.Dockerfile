# syntax=docker/dockerfile:1
# ==============================================================================
# superRestaurant — Imagen de producción para apps/kds (@super-restaurant/kds)
# ==============================================================================
# Build desde la raíz del monorepo:
#   docker build -f infra/docker/kds.Dockerfile -t super-restaurant-kds:local .
#
# Cómo medir el tamaño de la imagen y auditar sus capas:
#   docker images super-restaurant-kds:local --format "{{.Repository}}:{{.Tag}}\t{{.Size}}"
#   docker history --human --no-trunc super-restaurant-kds:local
#   # Opcional (inspección interactiva por capa):
#   dive super-restaurant-kds:local
#
# Notas de arquitectura y seguridad:
#   - apps/kds es una SPA estática (Vite) que carga su configuración en runtime
#     desde /config.json (ver apps/kds/src/config.ts). No se incrustan secretos
#     ni variables VITE_* en las capas de la imagen.
#   - En despliegue, montar /config.json en solo lectura en
#     /usr/share/nginx/html/config.json o servirlo desde el reverse proxy.
#   - Ejecuta nginx sin privilegios (UID/GID 101) escuchando en el puerto 8080.
# ==============================================================================

FROM node:24-slim AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN npm install -g --no-audit --no-fund pnpm@11.19.0 \
  && npm cache clean --force

WORKDIR /workspace

# ------------------------------------------------------------------------------
# Etapa 1: resolución de dependencias filtrada al grafo de @super-restaurant/kds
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
  && pnpm install --frozen-lockfile --filter @super-restaurant/kds...

# ------------------------------------------------------------------------------
# Etapa 2: compilación de paquetes compartidos y bundle estático Vite
# ------------------------------------------------------------------------------
FROM deps AS builder

COPY tsconfig.json ./tsconfig.json
COPY packages/config ./packages/config
COPY packages/shared-types ./packages/shared-types
COPY packages/sync-engine ./packages/sync-engine
COPY apps/kds ./apps/kds

RUN pnpm --filter @super-restaurant/kds... build

# ------------------------------------------------------------------------------
# Etapa 3: servidor estático mínimo no root (nginx-unprivileged)
# ------------------------------------------------------------------------------
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runner

COPY --chown=101:101 <<'EOF' /etc/nginx/conf.d/default.conf
server {
    listen 8080;
    server_name _;
    server_tokens off;

    root /usr/share/nginx/html;
    index index.html;

    location = /healthz {
        access_log off;
        default_type text/plain;
        return 200 "ok\n";
    }

    location = /config.json {
        add_header Cache-Control "no-store" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Referrer-Policy "no-referrer" always;
        try_files $uri =404;
    }

    location /assets/ {
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Referrer-Policy "no-referrer" always;
        try_files $uri =404;
    }

    location / {
        add_header Cache-Control "no-cache" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Referrer-Policy "no-referrer" always;
        try_files $uri $uri/ /index.html;
    }
}
EOF

COPY --from=builder --chown=101:101 /workspace/apps/kds/dist /usr/share/nginx/html

USER 101:101

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["wget", "-qO-", "http://127.0.0.1:8080/healthz"]

CMD ["nginx", "-g", "daemon off;"]
