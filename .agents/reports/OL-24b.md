# OL-24b — hallazgos de revisión PR #221 (REVIEW, nivel B)
- Cambios: `Caddyfile.tmpl` bloquea `/auth/v1/admin`, `/auth/v1/admin/*`, `/auth/v1/invite` y `/auth/v1/generate_link` con `respond 403` (matcher `@gotrueAdmin`, antes del proxy); añade `handle /api` y `handle /kds` con `redir * .../ 308`; `render-caddyfile.mjs` valida los tres puertos de `upstreams` con `asPort`.
- Archivos: `infra/local/Caddyfile.tmpl`, `infra/local/caddy/{Caddyfile.expected,render-caddyfile.mjs,render-caddyfile.test.mjs}`, `.agents/reports/OL-24b.md`.
- Verificación:
```text
$ node --test infra/local/caddy/render-caddyfile.test.mjs
1..7
# tests 7
# pass 7
# fail 0
```
- Casos nuevos: 403 admin antes del proxy, 308 de `/api` y `/kds`, upstreams válidos y rechazo de `"3000\n"`, `3000.5`, `80`, `null` en cada puerto.
- NO VERIFICADO: sintaxis real con `caddy validate` (binario `caddy` no está en PATH: `CADDY_NOT_FOUND`); arranque del gateway y respuestas HTTP reales.
- Riesgos/pendientes: confirmar con Caddy real que `redir * /api/ 308` y el matcher nombrado se compilan; sin `.codegraph` en el worktree; commit `1c0405df` en `harness/OL-24b`.
