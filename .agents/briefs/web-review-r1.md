# web-review-r1 — revisión cruzada de la web de la Ola 9/10
Agente: codex · Nivel: C · Tiempo estimado: 20 min · **solo lectura** (no escribas código)

## Objetivo
Revisar el diff de `harness/ola9-10-web` contra `main` (pantallas «Hoy», tablero gerencial, segmentos en la ficha
**y el fix B del API**) y reportar solo hallazgos P1 (bloquean el merge) con archivo:línea y evidencia.

## Alcance
- Solo lectura. Prohibido editar, commitear, hacer push o lanzar servidores/builds.
- Diff: `git diff main...HEAD` completo (`apps/web` **y** `apps/api/src/reports.ts` + su prueba).
- El cambio de `apps/api` es la tarea B `dash-api-today-fix` (503 real en dev: `branchToday` leía `app.restaurants`
  con `app_api`); está autorizado y no es una violación de alcance. Revísalo por corrección, no por alcance.
- Contexto: `docs/plans/plan-2026-11-30-ola9-ola10-dashboard-y-crm.md` §4.1–4.4 y §6.4; AGENTS.md §9, §14.

## Qué comprobar (P1 si falla)
- Cero aritmética de dinero/periodo en el cliente: ningún `*Minor` sumado, restado, dividido o comparado para
  producir otra cifra; los valores del servidor se formatean, no se recalculan.
- `null` del contrato se pinta `—`; nunca `0`, `null`, `undefined` ni una tarjeta inventada. Rol sin
  `reports.read` omite el bloque; viewer/auditor no ven importes (D9-1).
- Server actions validan sesión, cookie de sucursal, membresía y autorización, y comparan el scope del input;
  ninguna acción devuelve el token; `allowPhone: false` y ningún `phone` en la UI.
- `customer-editor.tsx`, `lib/customer-directory.ts`, `packages/**` y `apps/api/**` sin cambios (un escritor por
  archivo y nivel C).
- Sin `alert/confirm/prompt`, sin overlays sobre el área operativa, targets ≥44 px y foco visible en lo nuevo.
- Sin fugas de datos ni logs nuevos con PII; `Cache-Control` del endpoint intacto.
- Sin duplicar `formatMinorUnits` ni helpers existentes; sin `as any`/`@ts-ignore` nuevos.

## Hecho cuando
El informe trae el `git diff --stat` real y, por cada hallazgo, archivo:línea + por qué es P1 + comando o
fragmento que lo demuestra. Si no hay P1, dilo explícitamente y enumera los P2/P3.

## Reglas
- No propongas refactors fuera del diff. No toques archivos.
- Informe: `.agents/reports/web-review-r1.md`, máximo 15 líneas.
