# Brief m4-metrics-catalog (nivel D, escritor: gemini)

Trabajas en un worktree (rama `harness/m4-metrics-catalog`). No hagas commit ni push. Escribes **documentación únicamente**: el único archivo que puedes crear es `docs/architecture/metrics-catalog.md`. No toques código, migraciones ni contratos.

## Objetivo

Un catálogo de métricas del producto donde cada fila diga **de dónde sale el número** (tabla o consulta autoritativa), en qué **zona horaria** se corta, **quién es el dueño** del dato y en qué **estado** está (implementada / parcial / no existe). Es el insumo de la Ola 7 (SQL de reportes) y la garantía de que nada se calcula en el cliente.

## Fuentes que debes leer (y solo estas)

- `packages/shared-types/src/reports.ts` — `BranchDaySummaryV1`, `BRANCH_DAY_SUMMARY_CHANNELS`, `_METHODS`, `_MOVEMENT_TYPES`, `BranchDaySummaryTotalsV1`, `BranchDaySummaryRegisterV1`, `BranchDaySummaryShiftV1`.
- `apps/api/src/reports.ts` — servicio de resumen del día: qué campos devuelve y con qué consulta.
- `apps/web/src/app/app/reportes/**` (si existe) y `apps/web/src/lib/day-summary.ts` — qué pinta la UI y qué se calcula en el navegador.
- `apps/api/src/operational-shifts.ts` — turnos y caja.
- `apps/api/src/inventory/costing.service.ts` y `apps/api/src/inventory/items.service.ts` — costo medio, costo de receta, margen y alertas de mínimo.
- `supabase/migrations/2026*` — busca las funciones que agregan ventas, pagos, propinas, movimientos de caja e inventario (`grep -l "day_summary\|tip\|payment" supabase/migrations/*.sql`). No leas migraciones enteras si no hace falta: `grep -n` primero.
- `docs/architecture/RBAC_MATRIX_V1.md` y `docs/adr/ADR-013.md` solo para las reglas de permisos y de dinero.

## Formato exigido

Encabezado de 3–4 líneas: propósito, regla «ningún total se calcula en el cliente; el cliente solo formatea», y versión del contrato (`BRANCH_DAY_SUMMARY_SCHEMA_VERSION` si aplica).

Después, una tabla con **exactamente estas columnas**:

`| Métrica | Definición | Fuente autoritativa | Zona horaria | Dueño | Estado |`

- **Métrica**: nombre legible en español y, entre paréntesis, el campo del contrato si existe (p. ej. «Venta bruta (`grossSalesMinor`)»).
- **Definición**: fórmula en una frase, con la unidad (enteros en unidad menor) y qué incluye/excluye. Nada de «suma de ventas» sin decir qué cuenta como venta.
- **Fuente autoritativa**: tabla/función y columna reales (`app.payments.amount_minor`, `app_private.branch_day_summary(...)`), o «no existe» si no hay fuente.
- **Zona horaria**: `restaurant.time_zone` si el corte es del día del restaurante; `UTC` si es un instante; y qué pasa en el cambio de horario.
- **Dueño**: `api/reports`, `api/inventory`, `sql/app_private`, `web (solo formato)`… el módulo que manda sobre ese número.
- **Estado**: `implementada` (hay contrato y fuente y prueba), `parcial` (existe el número pero falta algo concreto, dilo en la definición) o `no existe`.

Filas mínimas (si alguna no tiene fuente, va con `no existe`):

1. venta bruta y venta neta;
2. tickets / número de órdenes cerradas;
3. ticket promedio;
4. ventas por canal (mesa, mostrador, para llevar, delivery);
5. ventas por método de pago (efectivo, tarjeta manual, transferencia);
6. propinas y su base de cálculo;
7. descuentos y cortesías;
8. cancelaciones y reembolsos (importe y motivo);
9. movimientos de caja por tipo y saldo de caja por turno;
10. turnos abiertos/cerrados y arqueo;
11. impuestos (si existe el dato);
12. costo medio por insumo y almacén;
13. costo de receta y margen estimado;
14. consumo de inventario por venta y mermas;
15. alertas de stock bajo mínimo (saldo derivado, nunca un booleano).

Debajo de la tabla, dos secciones cortas:

- **«Lo que no existe hoy y va a la Ola 7»**: lista numerada, una línea por hueco real (por ejemplo costo histórico por receta si el costo se recalcula con el catálogo vigente, o impuestos si no hay columna). Cada hueco con la tarea propuesta (`sql-<algo>`) y por qué no se puede inventar en la UI.
- **«Cómo se reconcilia»**: 3–5 viñetas con la comprobación que un humano puede hacer (p. ej. «suma de `payments` del día = `grossSalesMinor` de `/reportes`», «saldo de caja del turno = apertura + movimientos»).

## Reglas

- Nada de métricas inventadas: si no encuentras la fuente, la fila dice `no existe` y va a la sección de huecos. Cita `archivo:línea` en la definición cuando el dato sea sutil.
- No propongas cálculo en cliente ni en la UI: el cliente solo formatea y muestra.
- Español, sin emojis, sin UUIDs de ejemplo. Tabla legible en markdown.
- Máximo ~120 líneas de documento.

## Hecho cuando

`docs/architecture/metrics-catalog.md` existe, la tabla tiene las 15 filas mínimas o su justificación de ausencia, y toda fila con `implementada` cita una tabla/función real que encontraste leyendo el repo. Verifica con:

```
git status --short
git diff --stat
```

y pega la salida real. Citación de al menos tres fuentes verificadas con `grep -n` (comando y extracto).

## Informe

Escribe el informe en `C:\Users\Emmanuel G\Documents\ChatGPT\superRestaurant\.agents\reports\m4-metrics-catalog.md` (ruta absoluta): máximo 15 líneas con archivo creado, número de filas, huecos detectados y la verificación con su bloque de salida.
