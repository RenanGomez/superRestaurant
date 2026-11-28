# Brief report-export-web (nivel C, escritor: gemini)

Trabajas en un worktree (rama `harness/report-export-web`), a partir de `main` **con `report-export-csv` y `report-export-endpoint` ya fusionados**. **No hagas commit ni push.** No Supabase, ni migraciones.

Aplica Ponytail (AGENTS.md de DietrichGebert/ponytail): el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.

Si `pnpm` no resuelve en tu worktree por falta de `node_modules`, dilo y entrega el diff; el orquestador corre las puertas.

## Objetivo

Botón «Descargar CSV» en `/app/reports/day` que descarga el resumen del día a través de un route handler del propio web. El navegador **nunca** habla con el API ni calcula nada: recibe bytes.

## Archivos (solo estos)

1. `apps/web/src/app/api/reports/day-summary/export/route.ts` — **nuevo**.
2. `apps/web/src/lib/report-export.ts` — **nuevo** (helpers puros).
3. `apps/web/src/lib/report-export.test.ts` — **nuevo**.
4. `apps/web/src/app/app/reports/day/report-export-button.tsx` — **nuevo** (`"use client"`).
5. `apps/web/src/app/app/reports/day/page.tsx` — monta el botón.
6. `apps/web/tsconfig.test.build.json` — añade los dos archivos nuevos al `include`.
7. `apps/web/package.json` — añade el test a la cadena `test`, después de `node --import ./test/proxy-esm-loader.mjs .test-dist/lib/day-summary.test.js`:
   `&& node --import ./test/proxy-esm-loader.mjs .test-dist/lib/report-export.test.js`

Nada más. No toques `apps/api/**` ni `packages/**`.

## Contrato del endpoint del API (ya fusionado)

`GET {apiBaseUrl}/api/v1/reports/day-summary/export?branchId=<uuid>&restaurantId=<uuid>&date=YYYY-MM-DD&format=csv[&bom=1]`
con `Authorization: Bearer <accessToken>`. Respuestas:
`200` CSV (`content-type: text/csv; charset=utf-8`, `content-disposition: attachment; filename="day-summary_..."`),
`400 REPORT_EXPORT_RANGE_REJECTED` / `REPORT_EXPORT_FORMAT_REJECTED` / `REPORTS_REQUEST_REJECTED`,
`403 ACTION_NOT_AUTHORIZED`, `413 REPORT_EXPORT_TOO_LARGE` (`{ rows, maxRows }`), `504 REPORT_EXPORT_TIMEOUT`.

## 1. Route handler (`route.ts`)

Patrón exacto a seguir: `apps/web/src/app/api/sync/[action]/route.ts` (mismo repo).

- `export const dynamic = "force-dynamic"; export const runtime = "nodejs";`
- `GET(request: Request)`: lee `date` de `new URL(request.url).searchParams` y valida con `isCalendarDate` de `../../../../lib/day-summary`; `bom` solo `"1"`.
- Scope: **de la cookie**, nunca de la URL — `parseBranchPreference((await cookies()).get(BRANCH_PREFERENCE_COOKIE)?.value)` (`lib/memberships`). Sin scope → `401` sin cuerpo.
- Sesión: `new Response(null, { status: 401 })` si no hay, con el mismo patrón que el proxy de sync (`createServerSupabaseClient` + `supabase.auth.getSession()`).
- `fetch` al API con `AbortSignal.timeout(30_000)`, `cache: "no-store"`, y **reenvía** `content-type`, `content-disposition` y el status del API con el cuerpo en bytes (`await upstream.arrayBuffer()`). Nada de `JSON.parse` del CSV.
- Un fallo de red → `503` sin cuerpo, sin imprimir la ruta del API ni el token.
- No registres el token en logs.

## 2. Helpers puros (`lib/report-export.ts`)

Sin React, sin `fetch`, sin dinero:

```ts
export const EXPORT_FILENAME_FALLBACK = "day-summary.csv";
/** Mensaje en español para un status del API; undefined en 200. */
export function exportErrorMessage(status: number): string | undefined;
/** Etiqueta del botón según el estado. */
export function exportButtonLabel(state: "idle" | "busy"): string;
```

- `413` → `"El día supera 50 000 filas; exporta por turno."`
- `504` → `"El resumen tardó demasiado. Reintenta en un momento."`
- `401` → `"Tu sesión caducó. Vuelve a iniciar sesión."`
- `403` → `"Tu rol no puede exportar reportes de esta sucursal."`
- `400` → `"La fecha no es válida. Elige otra."`
- `200` → `undefined`; cualquier otro (`0` de red incluido) → `"No se pudo generar el archivo. Reintenta."`
- `exportButtonLabel("idle")` → `"Descargar CSV"`; `("busy")` → `"Generando…"`.

## 3. Botón (`report-export-button.tsx`)

- `"use client"`. Props: `{ readonly date: string }`.
- `min-h-11`, `rounded-xl border border-border bg-surface px-4 text-[14px] font-semibold`, foco visible como el resto de la página (`focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent`).
- Descarga sin salir de la página: `fetch("/api/reports/day-summary/export?..."  + encodeURIComponent(date), { credentials: "same-origin" })`; si `response.ok`, toma `blob()`, crea `URL.createObjectURL` y un `<a download>` con el nombre de `content-disposition` (o `EXPORT_FILENAME_FALLBACK`), y revoca la URL. Sin `window.open` y sin navegar.
- Mientras descarga: `disabled` y etiqueta de `exportButtonLabel("busy")`. Error: `role="alert"` con el texto de `exportErrorMessage(status)` (usa `0` si la promesa rechaza).
- **Prohibido** `alert`, `confirm`, `prompt`, `toFixed`, `toLocaleString` y cualquier cifra.

## 4. Página (`page.tsx`)

Monta `<ReportExportButton date={date} />` en la cabecera, junto al formulario de fecha (dentro del `div` de `flex flex-wrap items-end justify-between`, después del `<form>`), solo cuando hay `date` y el resumen no falló por permiso. No cambies nada más de la página.

## 5. Hecho cuando

- `report-export.test.ts` cubre los seis status de `exportErrorMessage` (incluido `0`), las dos etiquetas y que un status desconocido no devuelve `undefined`.
- Comandos (si hay `node_modules`):

```
pnpm --filter @super-restaurant/web run test
pnpm --filter @super-restaurant/web run typecheck
pnpm --filter @super-restaurant/web run lint
pnpm --filter @super-restaurant/web run build
pnpm --filter @super-restaurant/web run e2e:typecheck
```

Si no resuelve, entrega el diff y di qué no pudo correrse.

## Reglas

- No commit, no push, no PR, no Supabase.
- El navegador no calcula dinero, promedios ni permisos; el servidor decide.
- Sin `alert/confirm/prompt`; targets de 44 px; textos en español.
- Informe en `.agents/reports/report-export-web.md`, **máximo 15 líneas**, con el bloque ``` de comandos y salida real (o `NO VERIFICADO` con motivo). El pase visual lo hace el orquestador en navegador real.
