# spike-dash-sources — mapa verificado de las fuentes del dashboard
Agente: gemini · Nivel: B · Solo lectura · Tiempo estimado: 45 min

## Objetivo
Antes de escribir SQL, un mapa con `archivo:línea` de cada fuente del dashboard, para no reimplementar fórmulas. No escribas código ni migraciones: el único archivo que creas es el informe.

## Preguntas exactas
| Tarjeta | Fuente candidata | Qué confirmar |
|---|---|---|
| Ventas, tickets, ticket promedio, propinas, cancelaciones del día | `app_private.read_branch_day_summary` | claves exactas, tope de 50 turnos, qué devuelve un día vacío |
| Órdenes abiertas por estado | `app.orders` + máquina de estados | qué estados cuentan como «abierta»; si `branch-order-work-tray` ya tiene una función reutilizable |
| Stock bajo mínimo | `app_private.list_inventory_alerts` | conjunto que devuelve, `limit` útil y cómo señalar «hay más» |
| Turno y caja esperada | `read_cash_register_operational_report` / `operational_shifts` | qué hacer con varios turnos o ninguno abierto |
| Tiempos de cocina | `app.kds_events` | nombre de tabla y columnas (creación, listo, estación, ticket); ¿hay evento «listo» por ítem o por ticket? |
| Sync | `/api/sync` y `runtime-sync-runner` | qué expone hoy (pendientes, revisiones, última confirmación, motivo de no ser líder) |

## Entregable
`docs/architecture/dashboard-sources.md`, media página por tarjeta:
- `archivo:línea` de cada lector/función y de las columnas citadas.
- Forma exacta de la respuesta (claves) y límites duros.
- Veredicto por tarjeta: **medible hoy** / **medible con recorte** / **no medible** (con motivo y qué faltaría).
- Para `kds_events`: si no permite «creación → listo» por estación, dilo y propone qué sí se puede medir sin inventar fuente.
- Permisos: qué permiso exige cada lector (`reports.read`, `catalog.read`, `customers.read`).

## Reglas
- Solo lectura: no crees ni modifiques código, migraciones ni otros documentos.
- Cada afirmación con `archivo:línea`; nada «de memoria». Si algo no lo puedes confirmar, dilo.
- No propongas contratos nuevos: el contrato lo fija el plan.

## Informe
`.agents/reports/spike-dash-sources.md` (máximo 15 líneas) + el documento entregable.
