#!/usr/bin/env bash
# OL-73: espera a que el compose selfhost esté realmente listo.
# Uso: e2e/compose-smoke/wait-ready.sh <ruta-al-.env-de-prueba>
# Falla con el detalle y los logs del servicio que no alcanzó salud.
set -euo pipefail

env_file=${1:?falta la ruta del archivo de variables}
compose=(docker compose --env-file "$env_file" -f infra/docker/compose.yml)
deadline=$((SECONDS + 900))

compose_logs() {
  "${compose[@]}" ps -a || true
  "${compose[@]}" logs --no-color --timestamps || true
}

fail() {
  echo "[compose-smoke] ERROR: $*" >&2
  compose_logs >&2
  exit 1
}

# `init` es de un solo uso: debe terminar con código 0 antes de tocar la API.
while :; do
  init_id=$("${compose[@]}" ps -a -q init 2>/dev/null || true)
  if [ -z "$init_id" ]; then
    fail "el contenedor init no existe (¿falló docker compose up/build?)"
  fi
  state=$(docker inspect -f '{{.State.Status}} {{.State.ExitCode}}' "$init_id" 2>/dev/null || echo "missing 1")
  case "$state" in
    "exited 0") echo "[compose-smoke] init terminó correctamente"; break ;;
    "exited"*) fail "init terminó con $state" ;;
  esac
  [ "$SECONDS" -lt "$deadline" ] || fail "timeout esperando init ($state)"
  sleep 3
done

# Servicios con healthcheck de compose o de imagen.
for service in postgres api web kds caddy; do
  while :; do
    id=$("${compose[@]}" ps -q "$service" 2>/dev/null || true)
    if [ -z "$id" ]; then
      fail "el contenedor $service no existe"
    fi
    health=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || echo missing)
    case "$health" in
      healthy|running) echo "[compose-smoke] $service: $health"; break ;;
      unhealthy) fail "$service está unhealthy" ;;
      exited|dead) fail "$service terminó ($health)" ;;
    esac
    [ "$SECONDS" -lt "$deadline" ] || fail "timeout esperando $service ($health)"
    sleep 3
  done
done

# Comprobación de que el gateway responde por HTTPS con el host público.
for attempt in $(seq 1 60); do
  if curl -fsSk --max-time 5 "https://superrestaurant.localhost:8443/health" >/dev/null; then
    echo "[compose-smoke] gateway HTTPS responde /health"
    exit 0
  fi
  [ "$SECONDS" -lt "$deadline" ] || fail "timeout esperando HTTPS del gateway"
  sleep 2
done
fail "el gateway no respondió /health"
