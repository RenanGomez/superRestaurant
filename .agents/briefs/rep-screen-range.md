# Brief rep-screen-range (nivel C, escritor: gemini)

Trabajas en un worktree (rama `harness/rep-screen-range`) sobre `main` con **`rep-range-summary`, `rep-range-endpoint` y `rep-export-range-csv` ya fusionados**. **No hagas commit ni push.** No toques `apps/api`, ni SQL, ni migraciones.

Aplica Ponytail (AGENTS.md de DietrichGebert/ponytail): el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/accesibilidad.

Si `pnpm` no resuelve en tu worktree, dilo y entrega el diff; el orquestador corre las puertas y el pase visual.

Plan: `docs/plans/plan-2026-11-29-ola8-rango-y-formatos.md` §2.4.

## Regla que no se relaja

**Ningún importe, promedio ni total se calcula en la web.** La pantalla solo formatea enteros en unidad menor que llegan del servidor (`formatMinorUnits`). El rango lo suma el SQL; si la pantalla suma `days[]`, la tarea se rechaza. Las fechas de los presets sí se calculan en el servidor con `todayInZone` (aritmética de calendario, no de dinero).

## Archivos (solo estos)

1. `apps/web/src/lib/reports.ts` (añade `readBranchRangeSummary`)
2. `apps/web/src/lib/range-summary.ts` (nuevo: presets y vista pura)
3. `apps/web/src/lib/range-summary.test.ts` (nuevo)
4. `apps/web/src/app/app/reports/day/page.tsx`
5. `apps/web/src/app/app/reports/day/actions.ts`
6. `apps/web/src/app/app/reports/day/range-export-button.tsx` (nuevo, cliente)
7. `apps/web/src/app/api/reports/branch-range/export/route.ts` (nuevo, puente same-origin)
8. `apps/web/e2e/visual/reports-day.spec.ts` (actualiza la spec al nuevo flujo)
9. `apps/web/package.json` (solo añadir `.test-dist/lib/range-summary.test.js` a la cadena `test`, junto a `day-summary.test.js`)

## 1. Lectura del rango (`lib/reports.ts`)

`readBranchRangeSummary(token, baseUrl, scope, from, to): Promise<ReportsApiResult<BranchRangeSummaryV1>>`, calcado de `readDaySummary`:

- cuerpo con `parseBranchRangeSummaryRequestV1({ schemaVersion: 1, scope, from, to })`; si es `undefined` → `failure("invalid")`;
- `POST ${baseUrl}/api/v1/reports/branch-range`, `cache: "no-store"`, `AbortSignal.timeout(10_000)`;
- `parseBranchRangeSummaryV1` y defensa: `from`/`to`/`scope` deben ser los pedidos, si no `unavailable`;
- reutiliza `statusFailure`/`failure` existentes.

## 2. Helper puro (`lib/range-summary.ts` + prueba)

- `type RangePreset = "today" | "yesterday" | "last7" | "month" | "custom"`.
- `presetRange(preset, today: string): { from: string; to: string }` con aritmética UTC sobre fechas de calendario (`YYYY-MM-DD`): `today` = hoy..hoy, `yesterday` = ayer..ayer, `last7` = hoy-6..hoy, `month` = día 1 del mes de `today`..hoy. Nunca más de 31 días.
- `rangeQuery(params)` / `rangeHref(preset, today)` para construir las URLs `?from=..&to=..` (o `?date=..` para el detalle del día).
- `buildRangeView(summary: BranchRangeSummaryV1)` devuelve **solo formateo**: tarjetas (ventas, propinas, envíos, canceladas, ticket promedio) leídas de `summary.totals` y `summary.days[]` del servidor, y una fila por día con `date`, ventas, pagos y diferencia (`day.totals.salesMinor`, `day.totals.paymentCount`, `day.totals.cashTipsMinor` si la usas como diferencia de propinas — **elige un significado y documéntalo en una línea**; no inventes una diferencia entre días).
- El ticket promedio sale de `summary.totals.averageMinor` (`null` → «—» con detalle «Sin órdenes pagadas»). **No** lo recalcules.
- Pruebas: presets (incluido cambio de mes y de año), `last7` no pasa de 31 días, formateo de tarjetas con `averageMinor: null`, tabla por día en orden ascendente y sin aritmética propia (compara con los valores del fixture).

## 3. Puente de descarga (`app/api/reports/branch-range/export/route.ts`)

Copia el patrón exacto de `app/api/reports/day-summary/export/route.ts`:

- scope **solo** de la cookie de sucursal (`BRANCH_PREFERENCE_COOKIE`), nunca de la query; sesión de `createServerSupabaseClient`; sin sesión → 401;
- valida `from`/`to` con `isCalendarDate`; inválidos → 400;
- reenvía `GET ${env.apiBaseUrl}/api/v1/reports/branch-range/export?restaurantId&branchId&from&to&format=csv[&bom=1]` con `AbortSignal.timeout(30_000)`;
- reenvía `content-type`, `content-disposition` y `status`; cuerpo con `arrayBuffer()` **dentro** de `try` (un cuerpo sin leer deja la petición abierta y cuelga `networkidle`).

## 4. Pantalla (`page.tsx`, `actions.ts`, `range-export-button.tsx`)

- **h1:** `Reportes · {membership.branchName}`. Debajo, el selector de periodo.
- **Selector:** cinco opciones — Hoy, Ayer, Últimos 7 días, Mes en curso, Rango explícito. Las cuatro primeras son enlaces (`<a>` con `min-h-11`, `rangeHref`) calculadas con la zona del restaurante; la quinta es un `<form>` con dos `<input type="date" name="from">` y `name="to"` que envía a `selectSummaryRangeAction`. La opción activa se marca con `aria-current="page"`.
- **Vista del rango (por defecto, sin `date`):** tarjetas del rango, tabla **por día** (fecha enlazada a `/app/reports/day?date=<día>`) y botón «Descargar CSV del periodo» (`range-export-button.tsx`, mismo patrón que `ReportExportButton`: estado ocupado, error en `role="alert"`, nombre de archivo de `Content-Disposition`). Estados vacío (`Sin movimientos en este periodo`), error y generando explícitos. Si la API responde 400, el texto explica el límite: «El periodo máximo es de 31 días y el archivo de 50 000 filas.» (el servidor rechaza; la pantalla **no** recorta ni completa el rango).
- **Detalle del día (`?date=YYYY-MM-DD`):** conserva la vista actual exacta (tarjetas, tablas de canal/método, turnos y cajas) y su botón «Descargar CSV» (`day-summary_*.csv`), con un enlace «Volver al periodo». No dupliques la vista: extrae un componente local si hace falta, sin cambiar el marcado visible del día más que el enlace de vuelta.
- Mantén `dynamic = "force-dynamic"`, la comprobación de membership/sucursal y los redirects actuales.
- Accesibilidad: sin `alert/confirm/prompt`; targets ≥ 44 px (`min-h-11`); tablas con `scope="col"`/`scope="row"`; foco visible; errores en `role="alert"`; `aria-busy` o texto «Generando…» mientras descarga.

## 5. Spec visual (`e2e/visual/reports-day.spec.ts`)

Actualízala al flujo nuevo manteniendo el estilo actual (`trackVisualUi`, `assertVisualUi`, capturas en `docs/agentic/visual-2026-11-28/`):

1. `/app/reports/day` → h1 `Reportes · ...`, selector visible con las cinco opciones, región «Totales», tabla por día visible, botón «Descargar CSV del periodo» habilitado y con `min-h-11`; clic → descarga real `range-summary_*.csv` (cancelar el archivo como hoy).
2. Un día de la tabla (si hay filas) → navega al detalle y aparece «Descargar CSV» (`day-summary_*.csv`). Si la tabla está vacía, la prueba sigue verde sin este paso (documenta la rama en un comentario).
3. Conserva `expectFinalRoute` con la ruta real de cada paso y `assertBranchState`.

## Hecho cuando

```powershell
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/web run test
pnpm --filter @super-restaurant/web run typecheck
pnpm --filter @super-restaurant/web run lint
pnpm --filter @super-restaurant/web run e2e:typecheck
pnpm --filter @super-restaurant/web run build
```

El pase visual real (`E2E_VISUAL=1`, 1366×800 y 390×844) lo corre el orquestador.

## Reglas

- No commit, no push, no PR, no Supabase.
- Sin dependencias nuevas. Sin tocar `apps/api`, contratos ni SQL.
- Informe en `.agents/reports/rep-screen-range.md`, **máximo 15 líneas**, con bloque ``` de comandos y salida real (o `NO VERIFICADO` con motivo).
