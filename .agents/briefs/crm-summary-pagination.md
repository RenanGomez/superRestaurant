# Brief crm-summary-pagination

## Objetivo
El resumen de la ficha de cliente (`Resumen del periodo`) solo mira la primera página (200 filas) y por eso
puede decir «Sin actividad segmentable en el periodo» a un cliente que sí compró. Hay que recorrer el cursor
hasta encontrar al cliente, y distinguir «sin actividad» de «no se pudo determinar».

Tiempo estimado: 20 min.

## Alcance
- Editar SOLO:
  - `apps/web/src/lib/customer-segments.ts` (helper puro nuevo)
  - `apps/web/src/lib/customer-segments.test.ts` (pruebas del helper)
  - `apps/web/src/app/app/customers/customer-segment-summary.tsx` (usar el helper)
- Prohibido: tocar `segments-action.ts`, el API, SQL, otros componentes; `git commit`/`push`; instalar dependencias
  nuevas; `alert/confirm/prompt`.
- Temporales: solo `.harness/state/tmp/`; bórralos al terminar.

## Estado actual (léelo antes de editar)
`customer-segment-summary.tsx` hace UNA llamada a `loadCustomerSegmentsAction({ cursor: null, from, limit:
CUSTOMER_SEGMENTS_LIMIT_MAX, scope, segment: null, to })` y busca con `findCustomerSegmentSummary(page, customerId)`.
Si no aparece pinta «Sin actividad segmentable en el periodo.». Mantiene un `requestSequence` (ref) y un
`selectedCustomerId` (ref) para descartar respuestas viejas; **consérvalos** con el mismo comportamiento.
El archivo empieza con BOM (`EF BB BF`) antes de `"use client"`: **quítalo** (UTF-8 sin BOM, LF). No toques
otros archivos por el BOM.

`CustomerSegmentsV1` (packages/shared-types) trae `items`, `nextCursor: string | null`, `currency`, `timeZone`,
`moneyVisible?`. `loadCustomerSegmentsAction` devuelve `{ ok: true, value } | { ok: false }` y acepta
`cursor: string | null`.

## Qué implementar
1. Helper puro en `customer-segments.ts` (firma sugerida, ajústala si necesitas):

```ts
export type CustomerSegmentSummaryLookup =
  | { readonly status: "found"; readonly summary: CustomerSegmentSummaryView }
  | { readonly status: "empty" }        // se agotó el cursor sin encontrarlo: «sin actividad»
  | { readonly status: "undetermined" } // se agotó el tope de páginas: «no se pudo determinar»
  | { readonly status: "error" };

export const CUSTOMER_SEGMENT_SUMMARY_MAX_PAGES = 5;

export async function loadCustomerSegmentSummary(
  customerId: string,
  fetchPage: (cursor: string | null) => Promise<CustomerSegmentsRequestResult>,
  options?: { readonly maxPages?: number },
): Promise<CustomerSegmentSummaryLookup>
```

- Empieza en `cursor = null`; por cada página, si el cliente está en `items` → `found` (usa
  `findCustomerSegmentSummary`).
- Si no está y `nextCursor === null` → `empty`.
- Si no está y ya se hicieron `maxPages` (5) páginas → `undetermined`.
- Si `fetchPage` devuelve `ok: false` o lanza → `error`.
- Nunca sumes ni recalcules importes, ni ordenes filas: solo buscas la fila del cliente.
- No hagas peticiones en paralelo; secuencial y con corte.

2. Componente: usa el helper dentro del `useEffect` existente, pasando
`(cursor) => loadCustomerSegmentsAction({ cursor, from, limit: CUSTOMER_SEGMENTS_LIMIT_MAX, scope, segment: null, to })`.
Estados visuales (textos exactos):
- `found` → el `<dl>` actual (segmento, pedidos, gasto, última compra) + nota de importes ocultos.
- `empty` → «Sin actividad segmentable en el periodo.»
- `undetermined` → «No se pudo determinar el resumen del periodo.» con botón «Reintentar» (mismo patrón
  `attempt`/`role="alert"` que el error actual).
- `error` → el bloque actual «No se pudo cargar el resumen del periodo.» + «Reintentar».
- Mantén `requestSequence`/`selectedCustomerId` para descartar respuestas obsoletas (un cambio de cliente o de
  rango a mitad de recorrido no debe pintar nada).

3. Pruebas en `customer-segments.test.ts` (se ejecutan con el `pnpm test` de la web ya configurado):
   - cliente en la página 1 (una sola llamada);
   - cliente en la página 3 (tres llamadas, cursores encadenados en orden);
   - ausente con `nextCursor: null` en la página 1 → `empty`, una sola llamada;
   - ausente y tope agotado (5 páginas, todas con cursor) → `undetermined` y exactamente 5 llamadas;
   - error a mitad de camino (página 2 devuelve `ok:false`) → `error`;
   - (si es barato) `fetchPage` que lanza → `error`.
   Usa las peticiones simuladas, no red.

## Hecho cuando
- `findCustomerSegmentSummary` sigue exportado y probado como antes (no rompas sus pruebas).
- El componente no hace más de una petición cuando el cliente está en la página 1.
- No queda BOM en `customer-segment-summary.tsx` (primeros bytes `22 75 73 65` = `"use`).
- Evidencia en el result: salida real de
  `pnpm --filter @super-restaurant/web typecheck` y de la prueba de `customer-segments`.

## Pruebas (ahorro de cuota)
- Si el worktree no tiene `node_modules`: `pnpm install --frozen-lockfile --prefer-offline` una vez. Si tarda
  más de 8 min o falla, entrega el cambio y dilo en el result; el orquestador corre las puertas.
- Máximo 3 ciclos probar → corregir. Filtra la salida (`Select-Object -Last 30`).

## Ponytail
Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/tests.
