# dash-web-manager — vista gerencial de la semana
Agente: gemini · Nivel: C · Tiempo estimado: 40 min · `POST /reports/branch-range` ya existe en `main`

## Objetivo
Nueva pantalla `/app/reports/dashboard`: semana en curso y semana anterior lado a lado con `BranchRangeSummaryV1`.
Sin delta: `dash-range-compare` no se aceptó en este corte (queda como deuda). Cero aritmética de dinero en el
navegador: solo se pinta `totals` de cada respuesta.

## Archivos (solo estos)
- Nuevo: `apps/web/src/app/app/reports/dashboard/page.tsx`
- Nuevo: `apps/web/src/app/app/reports/dashboard/loading.tsx` (`role="status"`)
- Nuevo: `apps/web/src/lib/dashboard-period.ts` (helpers puros)
- Editable: `apps/web/src/app/app/app-nav.tsx` (añadir el enlace «Tablero» solo para `canReadReports`)

Prohibido: `lib/reports.ts` (lo edita `dash-web-today` en paralelo), `app/page.tsx`, `app/customers/**`,
`packages/**`, `apps/api/**`, `package.json`. No refactorices.

## Contexto exacto
- Contrato: `BranchRangeSummaryV1` y `BranchRangeSummaryTotalsV1` en `packages/shared-types/src/reports.ts`
  (`salesMinor`, `tipsMinor`, `paymentCount`, `ordersPaid`, `ordersPaidAmountMinor`, `averageMinor: number|null`).
- Cliente listo: `readBranchRangeSummary(token, baseUrl, scope, from, to)` en `apps/web/src/lib/reports.ts`
  (solo lectura; ya valida parser y eco de scope). No lo modifiques.
- Patrón de pantalla: `apps/web/src/app/app/reports/day/page.tsx:41-70` (sesión, cookie de sucursal, membresía,
  `getRequestAuthorizedBranch`). Roles con `reports.read`: owner, admin, manager, supervisor, viewer, auditor.
- Zona: `todayInZone(now, timeZone)` y `isCalendarDate` en `apps/web/src/lib/day-summary.ts`;
  `readBranchTimeZone(token, baseUrl, scope)` en `apps/web/src/lib/deliveries.ts`.
- Formato: `formatMinorUnits` de `lib/branch-order-work-tray.ts`; `—` para `averageMinor: null`.

## Cambio exacto
1. **`lib/dashboard-period.ts`** (puro, sin fetch):
   - `weekComparisonRanges(now: Date, timeZone: string): { current: {from,to}; previous: {from,to} }`.
     Semana ISO que empieza en lunes. `current` = lunes de esta semana … hoy; `previous` = los mismos días de la
     semana anterior (misma longitud, restando 7 días). Fechas `YYYY-MM-DD`, aritmética en UTC.
   - `buildWeekColumns(current, previous)` → columnas `[{ key:"current", title:"Semana en curso", from, to,
     rows:[{key,label,value}] }, { key:"previous", ... }]` con Ventas, Órdenes pagadas, Ticket promedio y
     Propinas, formateadas con `formatMinorUnits(currency)`. Nunca restes ni dividas importes.
2. **`page.tsx`**: auth/sucursal como el patrón; sin `reports.read` → aviso y enlace a Mesas. Calcula el rango
   con la zona de la sucursal y hace las **dos** llamadas (`current` y `previous`) en paralelo. Ambas `ok` →
   render; si una falla → `role="alert"` con «Reintentar» (enlace a la misma ruta); `unauthorized` → aviso de
   permiso. Dos columnas (`grid` 1 col en móvil, 2 en `lg`), cada una con su rango de fechas y «Ver resumen del
   día» a `/app/reports/day?from=…&to=…`. Vacío (ambas ventas y órdenes en 0): «Aún no hay ventas en este
   periodo» sin ocultar cifras.
3. **`app-nav.tsx`**: entrada `/app/reports/dashboard` «Tablero», visible solo con `canReadReports`, junto a
   «Resumen del día». No cambies el resto de la navegación.
4. Comentario `shortcut: delta de periodo pendiente (debt)` donde iría la comparación.

## Hecho cuando (evidencia real en el informe)
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/web run lint
pnpm --filter @super-restaurant/web run typecheck
```
Todo en 0. NO corras `test`, `build` ni servidores: el orquestador los corre una vez al integrar.

## Corrección 2 (obligatoria, tras la revisión del orquestador)
`BranchRangeSummaryV1` no trae `moneyVisible` y el endpoint de rango devuelve importes también a viewer/auditor.
D9-1 exige que **nunca vean importes**: la pantalla debe renderizar las dos columnas solo para
owner/admin/manager/supervisor. Para viewer/auditor, shell con aviso `role="status"` («Tu rol no incluye los
importes del tablero gerencial») y **sin hacer las dos llamadas**. No cambies los helpers ni sus firmas (dsh los
está probando en paralelo). Reejecuta `lint` y `typecheck` y reescribe el informe.

## Reglas
- Aplica Ponytail: cambio mínimo, reutiliza lo existente, sin recortar errores/a11y.
- Español, `—` para nulos, sin `alert/confirm/prompt`, targets ≥44 px, foco visible.
- No commitees ni hagas push. Informe: `.agents/reports/dash-web-manager.md`, máximo 15 líneas con salida real.
