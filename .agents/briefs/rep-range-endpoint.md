# Brief rep-range-endpoint (nivel B, escritor: codex)

Trabajas en un worktree (rama `harness/rep-range-endpoint`) sobre `main` con **`rep-range-summary` y `rep-export-range-csv` ya fusionados**. **No hagas commit ni push.** No toques SQL ni migraciones ni Playwright.

Aplica Ponytail (AGENTS.md de DietrichGebert/ponytail): el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.

Si `pnpm` no resuelve en tu worktree, dilo y entrega el diff; el orquestador corre las puertas.

Plan: `docs/plans/plan-2026-11-29-ola8-rango-y-formatos.md` §2.2. **Nada de aritmética aquí**: el rango lo calcula el SQL y lo valida el parser.

## Archivos (solo estos)

1. `apps/api/src/reports.ts`
2. `apps/api/src/reports.controller.ts`
3. `apps/api/src/reports.range.test.ts` (nuevo)
4. `apps/api/package.json` (solo añadir el test nuevo a la cadena `test`, junto a `reports.export.test.js`)

## 1. Servicio (`reports.ts`)

- `BranchDaySummaryPort` gana `rangeSummary(actorId: string, request: BranchRangeSummaryRequestV1): Promise<unknown>`; `PostgresBranchDaySummary` la implementa con
  `select app_private.read_branch_range_summary($1::uuid, $2::jsonb) as result`
  y el **mismo** desempaquetado defensivo que `daySummary` (una fila, un `result` propio, si no `unavailable`). No añadas otro provider ni otro token: el módulo ya inyecta este.
- `ReportsService.rangeSummary(principal, input): Promise<BranchRangeSummaryV1>`:
  - `parseBranchRangeSummaryRequestV1(input)` `undefined` → `ReportsError("range")`;
  - autoriza `reports.read` en `request.scope` con `MembershipAuthorizationService` (igual que el día), cualquier fallo → `authorization`;
  - `statusOf(raw)`: `denied` → `authorization`; `rejected` → `range`; `conflict` u otro → `unavailable`;
  - `parseBranchRangeSummaryV1(raw)`, y defensa en profundidad: `from`, `to` y `scope` deben ser exactamente los pedidos, si no `unavailable`.
- `ReportsErrorCode` gana `"range"`.

## 2. Controlador (`reports.controller.ts`)

`POST /reports/branch-range` (JSON, `Cache-Control: private, no-store`) devuelve `BranchRangeSummaryV1`.

`GET /reports/branch-range/export?restaurantId&branchId&from&to&format=csv[&bom=1]` devuelve CSV.

- `format !== "csv"` → `400 { code: "REPORT_EXPORT_FORMAT_REJECTED" }`.
- Rango inválido, `from > to`, fecha mala o más de 31 días → `400 { code: "REPORT_RANGE_REJECTED", from, to, maxDays: 31 }` (`from`/`to` tal como llegaron en la query, sin inventar).
- `403 { code: "ACTION_NOT_AUTHORIZED" }` en autorización.
- `503 { code: "REPORTS_UNAVAILABLE" }` en el resto.
- Cabeceras del CSV: `Content-Disposition: attachment; filename="range-summary_<branchId>_<from>_<to>_<YYYYMMDDTHHmmssZ>.csv"`, `Content-Type: text/csv; charset=utf-8`, `Cache-Control: private, no-store`.

**No dupliques el camino de exportación:** extrae del `exportDaySummary` actual un método privado (p. ej. `exportCsv(rows, filename, bom)`) que haga el `Promise.race` de 30 s (`504 REPORT_EXPORT_TIMEOUT`), `assertExportSize` (`413 REPORT_EXPORT_TOO_LARGE { rows, maxRows }`) y `serializeRfc4180`; úsalo en los dos endpoints. El comportamiento visible del export del día **no cambia** (mismas cabeceras, mismo nombre, mismo `bom`).

El `GET` usa `rangeSummaryRows(summary)` de `./reports/export/csv.js` (ya fusionado). No escribe nada ni cachea el rango.

## 3. Pruebas (`reports.range.test.ts`)

Con dobles del servicio (mismo estilo de `reports.export.test.ts`: guard real, `setup()` con `setHeader`) y un `BranchRangeSummaryV1` válido construido con `parseBranchRangeSummaryV1`:

1. `POST` devuelve el resumen y no toca cabeceras raras (`Cache-Control`).
2. `POST` con 32 días o `from > to` → 400 con `{ code: "REPORT_RANGE_REJECTED", from, to, maxDays: 31 }` y **el servicio no se llama**.
3. `POST` con error `authorization` → 403 `ACTION_NOT_AUTHORIZED`; con `unavailable` → 503.
4. `GET` `format=xlsx` → 400 `REPORT_EXPORT_FORMAT_REJECTED`.
5. `GET` ok → `Content-Disposition` con `range-summary_<branchId>_<from>_<to>_...`, `Content-Type` csv, `Cache-Control` y el cuerpo igual a `serializeRfc4180(rangeSummaryRows(summary))`.
6. `GET` con fecha inválida → 400 `REPORT_RANGE_REJECTED` y el servicio no se llama.
7. Regresión: `assertExportSize(50_001, 0)` sigue lanzando 413 `REPORT_EXPORT_TOO_LARGE` (mismo helper compartido).

Nota para el informe: 504 y 413 del `GET` comparten el helper extraído con el export del día (ya probado en `reports.export.test.ts`); si no añades prueba propia de 504, dilo como deuda de una línea.

## Hecho cuando

```powershell
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json
node .test-dist/reports.range.test.js
pnpm --filter @super-restaurant/api run test
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
pnpm --filter @super-restaurant/api run build
```

## Reglas

- No commit, no push, no PR, no Supabase.
- Sin dependencias nuevas. Sin tocar `apps/web`.
- Informe en `.agents/reports/rep-range-endpoint.md`, **máximo 15 líneas**, con bloque ``` de comandos y salida real (o `NO VERIFICADO` con motivo).
