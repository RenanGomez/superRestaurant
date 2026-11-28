# Brief report-export-endpoint (nivel B, escritor: codex)

Trabajas en un worktree (rama `harness/report-export-endpoint`). **No hagas commit ni push.** No Supabase, ni migraciones, ni Playwright.

Aplica Ponytail (AGENTS.md de DietrichGebert/ponytail): el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.

Si `pnpm` no resuelve en tu worktree por falta de `node_modules`, dilo y entrega el diff; el orquestador corre las puertas.

## Objetivo

`GET /api/v1/reports/day-summary/export`: descarga CSV del resumen del día **reutilizando** `ReportsService.daySummary` (una llamada por día). El endpoint no recalcula nada y **no escribe nada**.

En paralelo, otra tarea (`report-export-csv`, otro motor) escribe `apps/api/src/reports/export/csv.ts` con:

```ts
export function serializeRfc4180(rows: readonly (readonly string[])[], options?: { readonly bom?: boolean }): string;
export function daySummaryRows(summary: BranchDaySummaryV1): readonly (readonly string[])[];
```

**Ese módulo es el contrato: impórtalo, no lo escribas ni lo dupliques.** Si al empezar no existe todavía en tu worktree, escribe el import igual (`./reports/export/csv.js`) y declara en el informe que la compilación depende de la otra rama; el orquestador integra ambas.

## Archivos (solo estos)

1. `apps/api/src/reports.controller.ts` — añade el handler.
2. `apps/api/src/reports.ts` — solo si hace falta exponer el resumen al controlador sin duplicar autorización (idealmente **no lo toques**: `ReportsService.daySummary` ya sirve).
3. `apps/api/src/reports.export.test.ts` — **nuevo**.

**No toques `apps/api/package.json`**: otra tarea de esta ola registra su test ahí y se serializa. Entrega en el informe la **línea exacta** que hay que añadir a la cadena `test` (`&& node .test-dist/reports.export.test.js`), colocada después de `node .test-dist/reports.test.js`.

## Contrato del endpoint (fijo)

- `@Get("day-summary/export")` en `ReportsController`, con `@Header("Cache-Control", "private, no-store")`.
- Query: `branchId` (UUID), `date` (`YYYY-MM-DD`), `format` (solo `csv`), `bom` (`1` opcional). Los parámetros llegan como `string | undefined` (`@Query()`).
- **Una sucursal y un día por petición.** Si `date` falta, no es calendario o llega un rango (`from`/`to`, o una lista con comas), responde `400` con `{ code: "REPORT_EXPORT_RANGE_REJECTED", acceptedDates: [<la fecha aceptada si se pudo derivar>] }` y mensaje en español: `Una sucursal y un día por petición.`.
- `format` distinto de `csv` → `400 { code: "REPORT_EXPORT_FORMAT_REJECTED" }`.
- Autorización: la del resumen. Construye el cuerpo `{ schemaVersion: 1, scope: { restaurantId, branchId }, date }`. Necesitas `restaurantId` para el scope: tómalo de query `restaurantId` (UUID, requerido) y valídalo; si falta o no es UUID → `400 { code: "REPORTS_REQUEST_REJECTED" }` (mismo código que el resumen).
- Sucursal ajena o rol sin `reports.read` → `403 { code: "ACTION_NOT_AUTHORIZED" }` (lo ya devuelve `ReportsError("authorization")`).
- Límites de ADR-014: si el archivo supera **50 000 filas** o **20 MB**, `413 { code: "REPORT_EXPORT_TOO_LARGE", rows, maxRows }` **sin archivo parcial**. Si el resumen tarda más de **30 s**, `504 { code: "REPORT_EXPORT_TIMEOUT" }`.
- Respuesta OK: `content-type: text/csv; charset=utf-8` y
  `content-disposition: attachment; filename="day-summary_<branchId>_<date>_<YYYYMMDDTHHmmssZ>.csv"` (sello UTC de generación, `toISOString()` sin guiones ni milisegundos).
- Un día sin pagos devuelve **CSV válido** (cabecera + cero filas), nunca `404`.
- El handler devuelve el CSV como `string` con `@Header` (Nest lo envía tal cual) o `StreamableFile`; elige lo más simple que cumpla las cabeceras. No añadas dependencias.

## Contexto exacto

`apps/api/src/reports.controller.ts` hoy:

```ts
@Controller("reports")
export class ReportsController {
  public constructor(@Inject(ReportsService) private readonly reports: ReportsService) {}

  @Post("day-summary")
  @Header("Cache-Control", "private, no-store")
  public daySummary(@Req() request: unknown, @Body() body: unknown): Promise<BranchDaySummaryV1> {
    return this.map(() => this.reports.daySummary(getAuthenticatedPrincipal(request), body));
  }

  private async map<T>(operation: () => Promise<T>): Promise<T> {
    try { return await operation(); } catch (error: unknown) {
      if (!(error instanceof ReportsError)) throw unavailable();
      if (error.code === "request") throw new BadRequestException({ code: "REPORTS_REQUEST_REJECTED" });
      if (error.code === "authorization") throw new ForbiddenException({ code: "ACTION_NOT_AUTHORIZED" });
      throw unavailable();
    }
  }
}
```

`ReportsService.daySummary(principal, input)` valida el cuerpo con `parseBranchDaySummaryRequestV1`, autoriza `reports.read` en la sucursal exacta y devuelve `BranchDaySummaryV1` (rechaza `request` / `authorization` / `unavailable`). No dupliques esa lógica: **llámala**.

## Prueba `reports.export.test.ts` (hecho cuando)

Con `node:test` y un doble de `ReportsService` (objeto con `daySummary: async () => summary`), instancia el controlador y llama al handler:

1. Cabecera `content-disposition` exacta con el nombre pedido y `content-type` CSV.
2. `bom=1` devuelve cuerpo empezando por `\uFEFF`; sin `bom` no.
3. Rol sin permiso: el doble lanza `new ReportsError("authorization")` → `ForbiddenException` con `{ code: "ACTION_NOT_AUTHORIZED" }`.
4. `date` inválida → `BadRequestException`; `format=xlsx` → `REPORT_EXPORT_FORMAT_REJECTED`; `from`/`to` → `REPORT_EXPORT_RANGE_REJECTED` con `acceptedDates`.
5. Día sin pagos: el CSV tiene cabecera y cero filas de canal, y el status no es 404.
6. Límite: un resumen con más de 50 000 filas equivalentes → `REPORT_EXPORT_TOO_LARGE` con `{ rows, maxRows }` (puedes forzarlo con un doble que devuelva muchas filas en `salesByChannel`? no: cuenta filas **después** de `daySummaryRows`, así que basta con un `cancellations`/`salesByMethod` grande o, si el cómputo es caro, extrae la comprobación a una función exportada `assertExportSize(rows, bytes)` y pruébala directamente).
7. El cuerpo contiene **las filas del serializador** (compara con `serializeRfc4180(daySummaryRows(summary))`), sin recalcular importes.

Comandos (si hay `node_modules`):

```
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json
node .test-dist/reports.export.test.js
```

Si no resuelve, entrega el diff y di exactamente qué no pudo correrse.

## Reglas

- No commit, no push, no PR, no Supabase, no migraciones.
- Nada de dinero, promedios ni permisos calculados en el cliente: aquí solo servidor.
- Sin `alert/confirm/prompt` (no hay UI en esta tarea).
- No añadas dependencias ni toques `package.json`.
- Informe en `.agents/reports/report-export-endpoint.md`, **máximo 15 líneas**, con el bloque ``` de comandos y salida real, la línea exacta a añadir a `test` y cualquier `NO VERIFICADO` con su motivo.
