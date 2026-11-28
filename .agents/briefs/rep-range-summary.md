# Brief rep-range-summary (nivel A, escritor: codex)

Trabajas en un worktree (rama `harness/rep-range-summary`). **No hagas commit ni push.** No toques Supabase remoto ni Playwright. No edites migraciones ya aplicadas: creas **una** nueva.

Aplica Ponytail (AGENTS.md de DietrichGebert/ponytail): el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.

Si `pnpm` no resuelve en tu worktree (sin `node_modules`), dilo y entrega el diff; el orquestador corre las puertas.

El plan manda: `docs/plans/plan-2026-11-29-ola8-rango-y-formatos.md` §2.1. **No reinventes el contrato**; es el de ese documento y está copiado abajo.

## Archivos (solo estos)

1. `supabase/migrations/20261129000100_branch_range_summary.sql` (nuevo)
2. `packages/shared-types/src/reports.ts` (añade tipos y parser; no cambies lo existente del día)
3. `packages/shared-types/src/reports.runtime.test.ts` (añade pruebas; ya está en la cadena `test`)
4. `supabase/tests/branch_range_summary_invariants.sql` (nuevo)
5. `apps/api/src/operations/run-branch-day-summary-schema-verification.ts`
6. `.github/workflows/ci.yml` (solo el hook de la migración nueva)

## 1. Contrato exacto (`packages/shared-types/src/reports.ts`)

```ts
export const BRANCH_RANGE_SUMMARY_MAX_DAYS = 31 as const;

export interface BranchRangeSummaryRequestV1 {
  readonly schemaVersion: 1;
  readonly scope: BranchScope;
  readonly from: string;   // YYYY-MM-DD inclusivo, calendario del restaurante
  readonly to: string;     // idem, from <= to
}

export interface BranchRangeSummaryTotalsV1 {
  readonly salesMinor: number;
  readonly tipsMinor: number;
  readonly cashTipsMinor: number;
  readonly paymentCount: number;
  readonly ordersPaid: number;              // NÚMERO (conteo), no el objeto del día
  readonly ordersPaidAmountMinor: number;
  readonly averageMinor: number | null;
}

export interface BranchRangeSummaryV1 {
  readonly schemaVersion: 1;
  readonly scope: BranchScope;
  readonly from: string;
  readonly to: string;
  readonly timeZone: string;
  readonly currency: string;
  readonly days: readonly BranchDaySummaryV1[];   // ascendente, sin huecos, una por día
  readonly totals: BranchRangeSummaryTotalsV1;
}
```

Ojo: `totals.ordersPaid` es un **number**; el del día (`BranchDaySummaryV1.ordersPaid`) es un objeto `{ count, amountMinor, averageMinor? }`. No los confundas ni renombres el del día.

`parseBranchRangeSummaryRequestV1(value: unknown)` y `parseBranchRangeSummaryV1(value: unknown)` siguen el estilo del archivo: `exactRecord`, `own`, `Object.freeze`, `undefined` en cualquier duda. El parser **falla cerrado** si:

- `from`/`to` no son fechas de calendario reales (`YYYY-MM-DD`, no `2026-02-30`), o `from > to`, o hay más de 31 días inclusivos;
- `days.length` no es exactamente el número de días entre `from` y `to`;
- `days[i].date` no es el día esperado, o no van en orden ascendente y consecutivo;
- algún día trae `scope` distinto al del rango, o `currency`/`timeZone` distintos entre días y del rango;
- `totals` no es **exactamente** la suma de `days[]` (`salesMinor`, `tipsMinor`, `cashTipsMinor`, `paymentCount`, `ordersPaid` = Σ`days[].ordersPaid.count`, `ordersPaidAmountMinor` = Σ`days[].ordersPaid.amountMinor`), sin tolerancia;
- `totals.averageMinor` no coincide con la fórmula del día: `null` si `ordersPaid === 0`; si no, división entera **medio hacia arriba** de `ordersPaidAmountMinor / ordersPaid`, calculada con `BigInt` igual que el SQL (`(2*amount + count) / (2*count)`). Nada de `Math.round` con floats;
- cualquier entero no es `Number.isSafeInteger`.

Envuelve cada día con `parseBranchDaySummaryV1` (reutiliza; no dupliques su validación).

## 2. Migración `20261129000100_branch_range_summary.sql`

```sql
create or replace function app_private.read_branch_range_summary(p_actor_id uuid, p_request jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' ...
```

Reglas:

- Valida el sobre con `app_private.jsonb_has_exact_keys(p_request, array['schemaVersion','scope','from','to'])` y `scope` con `array['restaurantId','branchId']`, `schemaVersion` = `1`, ambos strings con regex de fecha y parseo a `date` dentro de `begin/exception` (mismo patrón que `20261128000100`). Cualquier duda → `pg_catalog.jsonb_build_object('status','rejected')`.
- `from > to`, o más de **31 días inclusivos**, o fecha fuera de `2000-01-01..2100-01-01` → `{"status":"rejected"}`.
- **Nada se recalcula:** por cada día llama
  `app_private.read_branch_day_summary(p_actor_id, jsonb_build_object('schemaVersion',1,'scope',...,'date',d::text))`
  y usa tal cual ese día en `days[]`. Si un día responde `denied`, `rejected` o `conflict`, el rango devuelve **ese mismo** objeto `{"status": ...}` y no inventa ceros.
- No compruebes permisos por tu cuenta: la función del día ya lo hace y devuelve `denied`. (El servicio del API valida `reports.read`; la función revalida con el actor.)
- `days` ascendente y sin huecos; un día sin movimientos es válido con ceros (lo devuelve así la función del día).
- `timeZone` y `currency` del rango son los del primer día; si algún día difiere → `{"status":"conflict"}`.
- `totals` = sumas exactas de `days[]` de `totals.salesMinor`, `totals.tipsMinor`, `totals.cashTipsMinor`, `totals.paymentCount`, `ordersPaid.count` y `ordersPaid.amountMinor`.
- `totals.averageMinor`: `null` si `ordersPaid` = 0; si no
  `(((amount::bigint * 2) + count) / (2 * count::bigint))` — **la misma fórmula del día** sobre `ordersPaidAmountMinor`. **No** uses `salesMinor`.
- Guard de rango seguro (`> 9007199254740991` en cualquier total o importe) → `{"status":"conflict"}`.
- Sin campo `truncated`.
- Al final del archivo, mismo patrón de grants que `20261007000700` líneas 320-325:

```sql
alter function app_private.read_branch_range_summary(uuid,jsonb) owner to postgres;
revoke all on function app_private.read_branch_range_summary(uuid,jsonb)
  from public, anon, authenticated, service_role, app_api;
grant execute on function app_private.read_branch_range_summary(uuid,jsonb) to app_api;
comment on function app_private.read_branch_range_summary(uuid,jsonb) is '...';
```

Cuerpo en `begin; ... commit;` como el resto de migraciones.

## 3. Invariantes `supabase/tests/branch_range_summary_invariants.sql`

`begin; ... commit;`, solo fixtures de test. Copia los helpers `pg_temp` probados de `supabase/tests/branch_day_summary_average_ticket_invariants.sql` (los `at_*`) y añade los que necesites. Datos deterministas con `restaurant.time_zone = 'America/Hermosillo'`, branch, membership `manager` vigente y actor `creator` de `auth.users`.

Escenario obligatorio (rango `2026-10-07`..`2026-10-09`, tres días):

- **10-07:** órdenes `O1` y `O2` pagadas con 30000 cada una ese día; orden `O3` con 50000 capturados el 10-07 y otros 50000 el 10-09; orden `O4` con 20000 capturados el 10-07 y 20000 el 10-11 (fuera del rango).
  → `salesMinor = 130000`, `paymentCount = 3`, `ordersPaid.count = 2`, `ordersPaid.amountMinor = 60000`.
- **10-08:** sin movimientos → día válido con ceros.
- **10-09:** `O3` cierra su último pago ese día → `salesMinor = 50000`, `paymentCount = 1`, `ordersPaid.count = 1`, `ordersPaid.amountMinor = 100000` (el importe de **todos** sus pagos capturados).

Comprobaciones que debe hacer el archivo (con `raise exception 'CODE'` como el resto):

1. `days` tiene 3 elementos, fechas `2026-10-07`,`2026-10-08`,`2026-10-09` ascendentes y el eco `from`/`to`/`scope` es exacto.
2. Día 10-07 exactamente: `totals.salesMinor=130000`, `ordersPaid.count=2`, `ordersPaid.amountMinor=60000`. Día 10-08 todo cero.
3. Totales del rango sin tolerancia: `salesMinor=180000`, `tipsMinor=0`, `cashTipsMinor=0`, `paymentCount=4`, `ordersPaid=3`, `ordersPaidAmountMinor=160000`.
4. `totals.averageMinor = 53333`, y **no** 60000 (el que saldría de `salesMinor / ordersPaid`). Este es el invariante que prueba que el promedio usa `ordersPaidAmountMinor`.
5. El día 10-09 prueba `salesMinor (50000) <> ordersPaid.amountMinor (100000)` y que su `averageMinor` es 100000.
6. 32 días inclusivos (`2026-10-01`..`2026-11-01`) → `{"status":"rejected"}`.
7. `from > to` → `{"status":"rejected"}`; fecha inválida (`2026-02-30`) → `{"status":"rejected"}`.
8. Actor sin membership en esa sucursal → `{"status":"denied"}`.
9. Un rango de 1 día (`2026-10-07`..`2026-10-07`) devuelve exactamente los mismos números que el día suelto (`read_branch_day_summary`), incluidos `averageMinor` y `ordersPaid`.

## 4. Verificador `apps/api/src/operations/run-branch-day-summary-schema-verification.ts`

- Tras aplicar `20261128000100`, aplica `20261129000100_branch_range_summary.sql` y después, bajo `SAVEPOINT invariant_file`, el archivo nuevo `branch_range_summary_invariants.sql` (mismo patrón que los demás).
- Añade `RANGE_SQL` equivalente a `READER_SQL` para `app_private.read_branch_range_summary(uuid,jsonb)` y afirma `{ hasReader: true, readerApi: true, readerAuthenticated: false, readerAnon: false, readerServiceRole: false }`.
- **Actualiza la aserción de funciones:** hoy exige `migrated.securityDefinerFunctions === baseline + 1`; con esta migración son **dos** funciones nuevas → `baseline + 2`. `baseline` y `postcheck` deben seguir idénticos.
- Comprueba también que rango desconocido responde `{"status":"denied"}` y no lanza.
- El `stage`/salida JSON y `local_cleanup stopped=true` no cambian.

## 5. CI `.github/workflows/ci.yml`

Dentro del `for file in supabase/migrations/*.sql`, después del bloque de `20261128000100` (línea ~164), añade:

```yaml
            if [[ "$file" == *20261129000100_branch_range_summary.sql ]]; then
              run_invariant branch_range_summary_invariants.sql
            fi
```

## Hecho cuando

```powershell
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/shared-types run test
pnpm --filter @super-restaurant/api run build
pnpm --filter @super-restaurant/api run verify:branch-day-summary-schema:rollback
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
```

Salida esperada del verificador: `"status":"ok"` con `priorMigrationsApplied` y `local_cleanup stopped=true`. Si no puedes correrlas, entrega el diff y di cuáles no corriste.

## Reglas

- No commit, no push, no PR, no Supabase remoto, no `supabase db push`.
- Una sola migración nueva; **no** edites `20261007000500` ni `20261128000100`.
- Sin dependencias nuevas.
- Informe en `.agents/reports/rep-range-summary.md`, **máximo 15 líneas**, con bloque ``` de comandos y salida real (o `NO VERIFICADO` con motivo).
