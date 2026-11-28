# Brief report-export-csv (nivel B, escritor: dsh)

Trabajas en un worktree (rama `harness/report-export-csv`). **No hagas commit ni push.** No toques Supabase, ni migraciones, ni Playwright. Alcance cerrado a los archivos del apartado «Archivos».

Aplica Ponytail (AGENTS.md de DietrichGebert/ponytail): el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.

Si `pnpm` no resuelve en tu worktree por falta de `node_modules`, dilo y entrega el diff; el orquestador corre las puertas.

## Objetivo

Convertir ADR-014 en código: un serializador CSV puro (RFC 4180) y el mapeo de un `BranchDaySummaryV1` a filas. **Ninguna lógica de negocio**: el serializador no calcula, no redondea y no formatea importes; solo compone texto a partir de lo que el servidor ya calculó.

## Archivos (solo estos)

1. `apps/api/src/reports/export/csv.ts` — **nuevo**.
2. `apps/api/src/reports/export/csv.test.ts` — **nuevo**.
3. `apps/api/package.json` — **una línea**: registrar el test en el script `test`, justo después de `node .test-dist/reports.test.js`.

Nada más. No toques `reports.ts`, `reports.controller.ts` ni `packages/shared-types`.

## 1. API pública del módulo (exacta)

```ts
import type { BranchDaySummaryV1 } from "@super-restaurant/shared-types";

export interface CsvOptions { readonly bom?: boolean }

export function serializeRfc4180(
  rows: readonly (readonly string[])[],
  options?: CsvOptions,
): string;

export function daySummaryRows(
  summary: BranchDaySummaryV1,
): readonly (readonly string[])[];
```

## 2. Reglas del serializador (no negociables)

- RFC 4180: un campo que contenga `,`, `"`, `\r` o `\n` va entre comillas dobles; cada comilla interna se duplica (`""`). Filas unidas con `\r\n` y **salto final** (`\r\n` al cierre de la última fila).
- `options.bom === true` antepone `\uFEFF`. Por defecto **apagado**.
- Cero `Number`, `toFixed`, `toLocaleString`, `parseInt` ni notación científica: los importes entran ya como `string` de entero en unidad menor. El serializador **no convierte tipos**.
- Campos y filas vacías conservan la coma (`a,,c`, `,` → `,\r\n`).
- Un valor que no sea `string` es error de programación (tipo), no validación de runtime: no añadas coerciones ni `String(...)` sobre `unknown`.
- Con `rows` vacío devuelve `""` (o `"\uFEFF"` si `bom`), sin `\r\n` suelto.

## 3. Mapeo (`daySummaryRows`)

La **primera fila es la cabecera**, siempre, aunque el día no tenga pagos:

```
seccion,concepto,zona,moneda,importe,conteo,detalle
```

Después, en este orden exacto (7 columnas por fila):

```
totales,pagos cobrados,<timeZone>,<currency>,<totals.salesMinor>,<totals.paymentCount>,propinas=<totals.tipsMinor>;efectivo=<totals.cashTipsMinor>
ordenes,pagadas,,<currency>,<ordersPaid.amountMinor>,<ordersPaid.count>,ticket=<ordersPaid.averageMinor o vacio>
entregas,cargo congelado,,<currency>,<deliveryFees.amountMinor>,<deliveryFees.orderCount>,
entregas,liquidadas,,<currency>,<deliveriesSettled.cashCollectedMinor>,<deliveriesSettled.count>,
cancelaciones,ordenes,<timeZone>,,,<cancellations.orders>,capturas=<cancellations.captures>;devolucion_pendiente=<cancellations.refundPendingMinor>
canal,<channel>,,<currency>,<amountMinor>,<paymentCount>,propina=<tipMinor>
metodo,<method>,,<currency>,<amountMinor>,<paymentCount>,propina=<tipMinor>
turno,<shiftId>,<timeZone>,,<openingFloatMinor>,<registers.length>,nombre=<name>;estado=<status>;abierto=<openedAt>;cerrado=<closedAt o vacio>
caja,<registerId>,<timeZone>,<currency>,<expectedCashBalanceMinor>,<movements.length>,turno=<shiftId>;estado=<status>;contado=<countedClosingBalanceMinor o vacio>;diferencia=<differenceMinor o vacio>
movimiento,<type>,<timeZone>,<currency>,<amountMinor>,<count>,caja=<registerId>;direccion=<direction>
```

Detalles que el plan delega y este brief fija:

- **`zona` es `summary.timeZone`** en las filas de corte de día (`totales`, `cancelaciones`, `turno`, `caja`, `movimiento`). El plan traía `y` en la fila de `cancelaciones`: es una errata del documento, se trata como `<timeZone>` — deja un comentario de una línea `// Errata del plan §2.1: la columna zona de cancelaciones es summary.timeZone.` (ver `docs/agentic/debt.md` para el registro).
- `canal`, `metodo`, `ordenes` y `entregas` llevan `zona` **vacía**, como en la tabla.
- `importe` y `conteo` van **vacíos** cuando el contrato no trae el dato; nunca `0` inventado. `ordersPaid.averageMinor` **no existe todavía**: esa celda va vacía y el serializador **no la calcula** (la trae `sql-average-ticket`). Accede con `(summary.ordersPaid as { readonly averageMinor?: number }).averageMinor` y deja el `as` con un comentario de una línea, o espera el campo — el parser de `shared-types` aún no lo acepta: **no lo añadas tú**.
- `null` en `countedClosingBalanceMinor`, `differenceMinor` y `closedAt` → celda vacía. Un `0` real es `"0"`.
- `pagos cobrados` (concepto) y los textos en español van tal cual; no traduzcas `channel`/`method`/`type` (van con su identificador).
- Un día sin pagos: cabecera + `canal`/`metodo` vacíos (cero filas de esos tipos) + las filas `totales`/`ordenes` con `0`/`""` según el contrato, + `turno`/`caja`/`movimiento` solo si existen.

## 4. Hecho cuando

`apps/api/src/reports/export/csv.test.ts` prueba, con salida real:

1. Un día con **dos canales, dos métodos, un turno con dos cajas y tres movimientos** produce las filas en el orden de la tabla (compara el array completo, no un `includes`).
2. Un campo con `,`, otro con `"` y otro con salto de línea salen escapados y se releen correctamente con un lector RFC 4180 mínimo escrito en el test.
3. `differenceMinor` negativo conserva el signo (`-150` → `-150`).
4. Día sin pagos → cabecera y las filas de canal/método ausentes.
5. `bom` apagado por defecto; con `bom: true` empieza por `\uFEFF`; `\r\n` final; filas vacías conservan la coma.

Comando (si tu worktree tiene `node_modules`):

```
pnpm --filter @super-restaurant/api run test
```

Si no resuelve, ejecuta al menos la compilación del archivo nuevo y dilo:
`npx tsc --noEmit --project apps/api/tsconfig.json` o explica por qué no pudo correrse.

## 5. Reglas

- No commit, no push, no PR.
- No Supabase, ni migraciones, ni datos reales.
- No `alert/confirm/prompt`.
- Nada de dinero calculado en la web ni en este módulo: aquí solo se serializa.
- No añadas dependencias.
- El informe va en `.agents/reports/report-export-csv.md`, **máximo 15 líneas**, con el bloque ``` de comandos y su salida real (o `NO VERIFICADO` y el motivo).
