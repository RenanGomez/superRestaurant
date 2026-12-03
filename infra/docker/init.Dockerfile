# syntax=docker/dockerfile:1
# ==============================================================================
# superRestaurant — imagen de inicialización de un solo uso para compose (OL-71)
# ==============================================================================
# Incluye Node 24 (para ejecutar el runner TS de apps/local-host con type
# stripping nativo) y postgresql-client-17 (psql + pg_dump del mismo major que
# el servidor). No contiene secretos: todo llega por variables de entorno.
# ==============================================================================

FROM node:24-slim AS jsdeps

WORKDIR /app/init

COPY infra/docker/init/package.json ./package.json

RUN npm install --omit=dev --no-audit --no-fund

FROM node:24-slim AS runner

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
  && install -d /usr/share/postgresql-common/pgdg \
  && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
  && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends postgresql-client-17 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=jsdeps /app/init/node_modules /app/init/node_modules
COPY infra/docker/init/apply.mjs /app/init/apply.mjs
COPY infra/docker/init/*.sql /app/bootstrap/
COPY apps/local-host/src/migrate.ts /app/local-host/migrate.ts

ENTRYPOINT ["node", "/app/init/apply.mjs"]
