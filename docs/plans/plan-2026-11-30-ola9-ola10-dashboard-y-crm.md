# Plan — Olas 9 y 10: dashboard operativo/gerencial y CRM sobre el directorio

Desarrolla §5 (Ola 9) y §6 (Ola 10) de `docs/plans/plan-2026-11-28-etapa-fase5.md`. Se escribe mientras la
Ola 8 termina su corte 1 (en `main` hasta #176; migración `20261129000100` aplicada a dev). **Nada de este plan
se lanza hasta que el corte 2 de la Ola 8 esté en `main`** (el dashboard reutiliza `BranchRangeSummaryV1` y el
serializador de exportación) y hasta que Emmanuel resuelva las dos decisiones de §1. No contiene código.

> **Actualización 2026-11-30:** el corte 2 de la Ola 8 está fusionado (#178 y #179) y las decisiones §1 están
> resueltas (ver `DECISIONS_PENDING.md`): «Hoy» en `/app` + gerencial en `/app/reports/dashboard`, `viewer` sin
> dinero, consentimiento explícito versionado y preferencias derivadas. El plan queda desbloqueado.

## 0. Objetivo y alcance

**Ola 9.** Que el encargado vea el turno en una sola pantalla (ventas, órdenes abiertas, cocina, caja, stock,
sync) y que la gerencia vea la semana contra la anterior, sin abrir cinco pestañas y sin que el navegador
calcule nada.

**Ola 10.** Que el directorio de clientes (`app.customers`, `customer_phones`, `customer_addresses`,
`customer_command_events`) pase de «lista con historial» a **segmentos medidos y consentimiento con
evidencia**. La ola no inventa marketing: no envía nada, no hay campañas ni puntos.

| Ola | Corte | Contenido | Sesiones | Migración |
|---|---|---|---|---|
| 9 | 1 | Datos: función del dashboard y tiempos de cocina (SQL) + contrato + endpoint | 1 | sí, una |
| 9 | 2 | Pantallas, tarjeta de sync, observabilidad y pase visual | 1 | no |
| 10 | 1 | ADR-017, segmentos en SQL + endpoint, ficha con segmento | 1 | sí, una |
| 10 | 2 | Consentimiento (tabla inmutable), preferencias derivadas y UI de consentimiento | 1 | sí, una |

**Fuera de alcance:** envío de mensajes/correos/WhatsApp, campañas, puntos o cupones, CFDI, comisiones y
asistencia (Ola 11), rentabilidad (Ola 12), gráficas históricas de más de 31 días, tablero en tiempo real por
websocket (el dashboard se refresca por navegación y por el revalidado al volver a la pestaña que ya existe en
`focus-revalidate.tsx`). La prueba del operador no se sustituye por ningún pase automatizado: ninguna fila de
«Día operable» pasa a DONE en estas olas.

## 1. Decisiones previas (las toma Emmanuel, no el agente)

| # | Antes de | Decisión | Efecto si falta |
|---|---|---|---|
| D9-1 | Corte 2 de la Ola 9 (`dash-web`) | ¿El dashboard vive como bloque «Hoy» en `/app` y vista gerencial en `/app/reports/dashboard`, o solo en ruta propia? ¿Qué ve un `viewer`: todo lo de `reports.read` o solo tarjetas sin dinero? | El corte 1 (datos) sí avanza; `dash-web` no se abre |
| D10-1 | `adr-017-crm` y corte 2 de la Ola 10 | ¿Consentimiento **explícito** para marketing (con texto versionado) o solo preferencias de contacto? ¿Se enviará algo algún día? | El ADR queda en propuesta; `crm-consent*` no se abren. Segmentos y ficha (corte 1) sí avanzan porque no envían nada |
| D10-2 | `crm-preferences` | ¿Las preferencias se **derivan** del historial o se **guardan** por cliente? | La tarea no se abre; el ADR documenta ambas |
| Todas | Cierre | Cuenta `viewer`/`auditor` de pruebas y prueba del operador (D1–D7, T1–T4) | `o5-compras-ui-read` sigue en REVIEW; D9-1 se cierra solo a medias |

Se registran en `DECISIONS_PENDING.md` y HANDOFF. Recomendación del orquestador (no vinculante): D9-1 →
bloque «Hoy» en `/app` más vista gerencial propia, y el `viewer` ve cantidades y estados pero el dinero solo con
`reports.read`; D10-1 → consentimiento explícito versionado aunque hoy no se envíe nada (barato ahora, caro de
reconstruir después); D10-2 → derivar.

**Resueltas el 2026-11-30, tal como se recomendaba:** D9-1 = «Hoy» en `/app` + `/app/reports/dashboard`, `viewer`
sin dinero (bloque omitido como `null`); D10-1 = consentimiento explícito versionado; D10-2 = preferencias
derivadas (el ADR documenta la alternativa guardada). La cuenta `viewer` de pruebas se crea en dev.

## 2. Reglas de ejecución (heredan de §2 del plan de etapa)

- **Reparto:** codex → SQL/dinero/estado · gemini → UI, visual, ADRs y spikes · dsh → tests, mecánicos,
  documentos, observabilidad. Con tres o más tareas cada motor recibe al menos una que escriba código; nunca
  todo a dsh. Lanzar con `.harness/bin/agent.ps1 -Engine <codex|gemini|dsh> -Id <id> -Write -Worktree` y
  anunciar el reparto en una línea. Revisión cruzada de otra familia, cero P1 antes del merge, P2/P3 a
  `docs/agentic/debt.md`.
- **Un escritor por archivo.** Compartidos y serializados: `apps/api/package.json`, `apps/api/src/app.module.ts`,
  `apps/api/src/reports.ts` y `reports.controller.ts`, `packages/shared-types/src/reports.ts` (y su nuevo
  hermano `dashboard.ts` / `customer-segments.ts`, ver §3.2 y §6.2), `apps/web/package.json`,
  `apps/web/src/app/app/page.tsx`, `apps/web/src/app/app/customers/page.tsx` y `supabase/migrations`.
- **Una migración por corte**, siempre nueva, con §19.6 completo: sonda rollback-only, respaldo schema-only
  verificado, dry-run exacto, apply único a dev, postcheck y segundo dry-run. Preflight READ_ONLY al abrir y al
  cerrar. Las migraciones de cada ola se encadenan tras la última aplicada (`20261129000100`).
- **Contrato antes de código:** los tipos de §3.2 y §6.2 los fija este plan; nadie los reinventa.
- **Nada calculado en el cliente:** ni sumas, ni promedios, ni segmentos, ni percentiles, ni «hace X minutos»
  como regla de negocio. El navegador formatea enteros y marcas de tiempo.
- **Zona horaria:** todo corte «hoy», «semana» o «últimos 30 días» usa `app.restaurants.time_zone`, nunca la del
  navegador ni la del servidor.
- **PII:** ningún log ni respuesta de dashboard incluye teléfonos, correos ni direcciones. En CRM, teléfonos solo
  con `customers.read` (ver §6.2).
- **Puertas por PR:** `shared-types` build+test; API test/lint/typecheck/build + verificador SQL del corte; web
  test/lint/typecheck/e2e:typecheck; CI verde (Verify, PostgreSQL, Playwright); pase visual 1366×800 y 390×844
  con consola y red limpias; `git diff --check` con `core.whitespace cr-at-eol`; smoke regenerado si hay UI.
- **Lecciones heredadas:** dsh puede morir sin informe (revisar el worktree); codex puede perder el ejecutor a
  media ola (relevar a gemini y anotarlo); `pnpm --filter` en un shell que se corta mata al motor (lanzar en
  segundo plano real); commits con `git commit -F`; el push a `main` está bloqueado, PR siempre; el API corre
  desde `apps/api/dist` (reconstruir `shared-types` y API antes del flujo HTTP).
- **Regla de corte:** una ola que pase de dos sesiones o acumule dos P1 en el mismo archivo se cierra con lo
  verde; lo pendiente pasa a la siguiente con su id.

---

# OLA 9 — Dashboard operativo y gerencial

## 3. Corte 1 de la Ola 9 — los datos (una sesión)

### 3.1 Spike previo: `spike-dash-sources` (B, gemini, solo lectura, 45 min)

Antes de escribir SQL, mapa verificado (con archivo:línea) de cada fuente del dashboard, para no reimplementar
fórmulas:

| Tarjeta | Fuente candidata | Pregunta del spike |
|---|---|---|
| Ventas, tickets, ticket promedio, propinas, cancelaciones del día | `app_private.read_branch_day_summary` | Ya existe; confirmar claves exactas y el tope de 50 turnos |
| Órdenes abiertas por estado | `app.orders` + máquina de estados | ¿Qué estados cuentan como «abierta»? ¿Existe ya una función de bandeja (`branch-order-work-tray`) reutilizable? |
| Stock bajo mínimo | `app_private.list_inventory_alerts` | Devuelve un conjunto; ¿cuántos devolver como máximo (`limit`) y cómo señalar «hay más»? |
| Turno y caja esperada | `read_cash_register_operational_report` / `operational_shifts` | ¿Qué hace el dashboard cuando hay varios turnos o ninguno abierto? |
| Tiempos de cocina | `app.kds_events` | Confirmar nombre de tabla, columnas (creación, listo, estación, ticket) y si hay evento «listo» por ítem o por ticket |
| Sync | `/api/sync` (outbox, revisiones, última confirmación) | Qué devuelve hoy y qué decide `runtime-sync-runner` |

Entrega `docs/architecture/dashboard-sources.md`. Sin ese mapa no se abre `dash-kpi-function`. Si el spike
descubre que `kds_events` no permite medir «creación → listo» por estación, la tarea 3.3 se reduce a lo medible
y lo no medible queda como deuda con su id (no se inventa una fuente).

### 3.2 `dash-kpi-function` (A, codex) — una llamada, todas las tarjetas «Hoy»

| Archivo | Qué |
|---|---|
| `supabase/migrations/2026113*_branch_operational_dashboard.sql` (nuevo; fecha tras `20261129000100`) | `app_private.read_branch_operational_dashboard(p_actor_id uuid, p_request jsonb)`, `SECURITY DEFINER`, `search_path = ''`, `REVOKE` a `public/anon/authenticated/service_role` y `GRANT EXECUTE` solo a `app_api` |
| `packages/shared-types/src/dashboard.ts` (nuevo) | `BranchOperationalDashboardV1` + `parseBranchOperationalDashboardV1` |
| `packages/shared-types/src/dashboard.runtime.test.ts` (nuevo) | Contrato y coherencia |
| `supabase/tests/branch_operational_dashboard_invariants.sql` (nuevo) | Invariantes con datos reales |
| `apps/api/src/operations/run-branch-day-summary-schema-verification.ts` | Aplica la migración nueva y corre el archivo nuevo |
| `.github/workflows/ci.yml` | Hook `run_invariant` tras la migración nueva |

Contrato (lo fija este plan):

```ts
export const BRANCH_OPERATIONAL_DASHBOARD_SCHEMA_VERSION = 1;

interface BranchOperationalDashboardV1 {
  readonly schemaVersion: 1;
  readonly restaurantId: string;
  readonly branchId: string;
  readonly date: string;                 // día local de la sucursal (YYYY-MM-DD)
  readonly generatedAt: string;          // ISO UTC del servidor
  readonly timeZone: string;             // app.restaurants.time_zone
  readonly currency: string;
  readonly today: {                      // copia literal de read_branch_day_summary, sin recalcular
    readonly salesMinor: number;
    readonly tipsMinor: number;
    readonly paymentCount: number;
    readonly ordersPaid: { readonly count: number; readonly amountMinor: number; readonly averageMinor: number | null };
    readonly cancellations: { readonly orders: number; readonly captures: number; readonly refundPendingMinor: number };
  };
  readonly openOrders: {                 // conteos por estado, orden fijo
    readonly byStatus: readonly { readonly status: string; readonly count: number }[];
    readonly total: number;              // = suma de byStatus[].count
  };
  readonly stockAlerts: {
    readonly count: number;              // total real de alertas
    readonly items: readonly InventoryStockAlertV1[]; // hasta 10, mayor déficit primero
    readonly hasMore: boolean;           // count > items.length
  };
  readonly cash: {
    readonly openShifts: number;
    readonly registers: readonly { readonly registerId: string; readonly expectedCashBalanceMinor: number }[];
  };
  readonly kitchen: null | KitchenTimesV1;   // null si la tarea 3.3 no entra en este corte
}
```

Reglas (no negociables):

- **Nada se recalcula de otra forma.** `today` sale de `read_branch_day_summary`, `stockAlerts` de
  `list_inventory_alerts`, `cash` de la misma agregación que el reporte de caja. La función solo orquesta,
  recorta y valida; si una subconsulta responde `denied`, `rejected` o `conflict`, el dashboard responde igual
  y no inventa ceros. Sin tablas nuevas.
- **Permisos:** el servicio resuelve `reports.read` en la sucursal exacta antes de llamar; la función
  revalida con el actor. Para `stockAlerts` se exige además `catalog.read`; **si el actor no lo tiene, el
  bloque `stockAlerts` se omite y el contrato lo declara** (`stockAlerts: null`), no se devuelve un cero que
  parezca «sin alertas». Lo mismo aplicará a lo que D9-1 decida para el `viewer`. Sucursal ajena →
  `403 ACTION_NOT_AUTHORIZED`.
- **Una sola ida a la base** desde NestJS; el costo se mide (`EXPLAIN (ANALYZE, BUFFERS)` con datos
  sintéticos de 5 000 órdenes) y se anota en el informe. Presupuesto: p95 por debajo de 300 ms en la base de
  desarrollo; si lo supera, se reporta y se decide en el momento, no se esconde.
- El parser **falla cerrado**: `openOrders.total` igual a la suma de `byStatus`, `stockAlerts.hasMore`
  coherente con `count` e `items.length`, divisas y zona horaria consistentes, `averageMinor` nulo si
  `ordersPaid.count = 0`.

Hecho cuando: una prueba compara cada número del dashboard contra su pantalla/función de origen (day-summary,
alertas, caja) con los mismos datos; con 12 alertas devuelve `items.length = 10`, `count = 12`,
`hasMore = true`; un actor sin `catalog.read` recibe `stockAlerts: null`; un actor de otra sucursal recibe
403; el verificador queda `status=ok` con `local_cleanup stopped=true`.

### 3.3 `dash-kitchen-times` (A, codex) — misma migración, función hermana

- `app_private.read_branch_kitchen_times(p_actor_id uuid, p_request jsonb)` → `KitchenTimesV1`: por estación,
  `count`, `avgSeconds` y `p90Seconds` de «creación → listo» en una **ventana de 7 días locales**, sobre
  `app.kds_events`. Entero en segundos; sin cronómetro en cliente. El dashboard la llama dentro de
  `read_branch_operational_dashboard` (campo `kitchen`) para conservar «una sola ida».
- Percentil: definido explícitamente en el brief y en el catálogo (p. ej. `percentile_disc(0.9)` sobre los
  tiempos ordenados). La elección queda escrita para que la prueba sea determinista.
- Estaciones sin eventos en la ventana → fila con `count = 0` y `avgSeconds = null`, `p90Seconds = null`; la
  pantalla muestra `—`, nunca `0`.
- **Misma migración que 3.2** (una por corte): el mismo escritor (codex) hace ambas, 3.2 primero.
- Hecho cuando: SQL con tickets sintéticos de 5 y 20 minutos da `avgSeconds = 750` y el p90 esperado; sin
  eventos, `null`; un ticket de otra sucursal nunca entra.

### 3.4 `dash-endpoint` (B, codex)

| Archivo | Qué |
|---|---|
| `apps/api/src/reports.controller.ts` | `GET /api/v1/reports/branches/:branchId/dashboard` |
| `apps/api/src/reports.ts` | Servicio: resuelve permisos, llama a la función, parsea con `parseBranchOperationalDashboardV1` |
| `apps/api/src/reports.dashboard.test.ts` (nuevo) | Contrato HTTP |

- Respuestas: `200`, `403 ACTION_NOT_AUTHORIZED`, `503` si la base no responde (sin filtrar detalle SQL). Cabeza
  `Cache-Control: no-store`.
- Sin parámetros de fecha: es «hoy» de la sucursal. La vista gerencial (§4.2) usa el endpoint de rango de la
  Ola 8, no uno nuevo.
- Hecho cuando: pruebas de contrato para 200/403/503, el parser rechaza una respuesta incoherente y la ruta
  aparece en OpenAPI si el repo la genera.

### 3.5 `dash-sync-health` (B, dsh) — solo consume lo existente

- Hook/lectura de cliente que reutiliza el estado ya expuesto por `/api/sync` y `runtime-sync-runner`
  (pendientes, revisiones, última confirmación, motivo de «no soy líder»). **No añade endpoint ni columna.**
- Hecho cuando: con outbox vacío dice «0 pendientes»; con eventos pendientes el número coincide con la barra de
  sync existente; con el navegador sin liderazgo muestra el motivo que ya calcula el runner. Pruebas unitarias
  del mapeo estado → texto.

### 3.6 `dash-observability` (B, dsh)

- Log estructurado `dashboard.read` con `correlationId`, `restaurantId`, `branchId`, `durationMs` y `outcome`;
  sin correo, teléfono, nombre ni dirección. Prueba que **falla si alguien añade un campo PII** (lista blanca de
  campos, no lista negra).
- Hecho cuando: la prueba de lista blanca pasa y rompe con un campo extra.

### 3.7 Reparto y orden del corte 1 de la Ola 9

| # | Tarea | Nivel | Motor | Fase |
|---|---|---|---|---|
| 1 | `spike-dash-sources` | B | gemini | A (arranque, solo lectura) |
| 2 | `dash-kpi-function` + `dash-kitchen-times` (una migración) | A | codex | B (con el spike fusionado) |
| 3 | `dash-sync-health` | B | dsh | A (no depende del SQL) |
| 4 | `dash-observability` | B | dsh | B (necesita el servicio) |
| 5 | `dash-endpoint` | B | codex | C (con la migración fusionada) |

Tres tiempos: **(A)** spike gemini + sync-health dsh en paralelo · **(B)** con el spike en `main`, codex
escribe la migración; dsh observabilidad cuando exista el servicio · **(C)** con la migración fusionada y
aplicada a dev, endpoint. Gemini queda libre en B/C: arranca en el corte 2 con un **contrato mock** (§4) o toma
el spike de la Ola 10 (`spike-crm-sources`, §6.1) para no quedar ocioso.

## 4. Corte 2 de la Ola 9 — las pantallas (una sesión, con el corte 1 en `main`)

### 4.1 `dash-web-today` (C, gemini)

- `/app` gana el bloque «Hoy» (si D9-1 lo confirma) con tarjetas: ventas, tickets, ticket promedio, propinas,
  órdenes abiertas por estado, cancelaciones, caja esperada por sesión, stock bajo (con «y N más» si
  `hasMore`), tiempos de cocina por estación y sync.
- El navegador solo pinta lo que trae el servidor; `—` donde el valor es `null`; fecha/hora en la zona de la
  sucursal. Estados: cargando (`role="status"`), error (`role="alert"` con reintento), vacío («Aún no hay
  ventas hoy»), sin permiso (tarjeta omitida, no cero).
- Tarjetas con `min-h-11`, texto en español, sin `alert/confirm/prompt`, sin overlays sobre el área
  operativa. Cada tarjeta enlaza a su pantalla de origen (Caja, Inventario, Pedidos, Reportes) para que los
  números sean verificables con un clic.
- Hecho cuando: cada número coincide con su pantalla de origen con los mismos datos y el pase visual de §4.4
  queda limpio.

### 4.2 `dash-web-manager` (C, gemini) — vista gerencial

- `/app/reports/dashboard` (o la ruta que fije D9-1): semana en curso y semana anterior desde
  `BranchRangeSummaryV1` (dos llamadas al endpoint de rango, ya en `main`). Muestra ventas, tickets, ticket
  promedio y propinas de cada semana y **la diferencia calculada por el servidor**.
- **Esto exige una decisión de contrato:** la comparación (`delta` absoluto y porcentual) no se calcula en el
  navegador. Se resuelve así: el endpoint de rango acepta `compare=previous` y devuelve `previous` con el mismo
  contrato y `delta` entero calculado en SQL/servicio (porcentaje en basis points enteros, redondeo medio hacia
  arriba, `null` si la base es 0). Esto es una tarea B de codex (§4.3) que **precede** a 4.2; si no entra, la
  vista gerencial se entrega **sin delta** (dos columnas lado a lado) y el delta queda como deuda con id.
- Hecho cuando: los números de cada semana coinciden con la pantalla de reportes del mismo rango y no hay
  aritmética en el cliente (revisión explícita del diff).

### 4.3 `dash-range-compare` (B, codex) — solo si se acepta el delta

- Extiende el servicio de rango con `compare=previous`: periodo anterior de igual longitud inmediatamente
  previo, `delta` por métrica en unidades menores y `deltaBasisPoints` entero (`null` si la base es 0).
  Parser falla cerrado si `previous` no tiene la misma longitud o `delta` no cuadra con la resta.
- Archivos: `packages/shared-types/src/reports.ts`, `apps/api/src/reports.ts`, `reports.controller.ts`, prueba
  nueva. **Serializado con cualquier otra edición de esos archivos** (compartidos).
- Hecho cuando: rangos de 7 días contra los 7 previos con datos distintos dan deltas exactos y `deltaBasisPoints
  = null` cuando la base es 0.

### 4.4 `dash-visual` (C, gemini, pase)

- Pase visual de ambas rutas en 1366×800 y 390×844: consola y red limpias, sin desbordes, targets de 44 px,
  foco visible y teclado. Estados cargando/error/vacío forzados (API detenida, sucursal sin ventas). Capturas
  a `docs/smoke/` y smoke regenerado (§19.5).
- Hecho cuando: el pase queda registrado sin P1 y el smoke enumera cada pantalla con su estado.

### 4.5 Reparto del corte 2 de la Ola 9

| # | Tarea | Nivel | Motor | Fase |
|---|---|---|---|---|
| 1 | `dash-range-compare` (opcional) | B | codex | A |
| 2 | `dash-web-today` | C | gemini | A |
| 3 | `dash-web-manager` | C | gemini | B (tras 1; mismo motor que 2, secuencial) |
| 4 | `dash-visual` | C | gemini | C |
| 5 | Pruebas de unidad de helpers puros de UI y regresión de textos | B | dsh | B |

Si `dash-range-compare` no entra, `dash-web-manager` se entrega sin delta y no hay trabajo de codex en este
corte; en ese caso codex toma `crm-segments-sql` por adelantado (§7) si su contrato ya está fijado.

---

# OLA 10 — CRM sobre el directorio existente

## 5. Punto de partida verificado (resumen; el spike lo confirma con archivo:línea)

- El directorio existe: `customer-directory.ts`/`controller`, `customer-order-history.ts` (historial de pedidos
  por cliente) y la ficha web `apps/web/src/app/app/customers/` con `customer-editor.tsx` (54 KB),
  `history-action.ts` y `open-captures-action.ts`.
- Tablas citadas por el plan de etapa: `app.customers`, `customer_phones`, `customer_addresses`,
  `customer_command_events`. No hay hoy tabla de consentimiento, segmentos persistidos ni preferencias.
- Principio: **medir sobre lo que ya existe**. Los segmentos se calculan en servidor sobre
  `orders`/`payments`/`customers`; no se crean tablas de segmentos ni «clientes marketing».

## 6. Corte 1 de la Ola 10 — ADR y segmentos (una sesión)

### 6.1 `adr-017-crm` (D, gemini) + `spike-crm-sources` (B, gemini, solo lectura)

El spike entrega `docs/architecture/crm-sources.md` (mapa de dónde vive cada dato por cliente: último pedido,
conteo, gasto, canal, teléfonos y su visibilidad) y el ADR queda **escrito como propuesta** cuando D10-1/D10-2
faltan. Contenido del ADR (`docs/adr/ADR-017.md`):

- **Qué es un segmento** y sus umbrales exactos, para que la SQL y la prueba hablen de lo mismo (§6.2).
- Preferencias **derivadas** frente a **guardadas** y el costo de cada una.
- Consentimiento: canales (p. ej. `marketing_email`, `marketing_whatsapp`, `marketing_sms`), estado (`granted`,
  `revoked`), texto y **versión** del texto, quién lo recoge (actor) y cuándo (`occurredAt` del dispositivo,
  `receivedAt` del servidor), y que el estado vigente es **el último evento**, nunca una bandera mutable.
- **Retención y supresión** (LFPDPPP, AGENTS §13): qué se conserva de un cliente que pide supresión (el
  historial financiero y de pedidos no se borra: se anonimiza la identidad), derecho de acceso/exportación,
  plazos. Si el ADR no puede decidir sin Emmanuel, lo marca como pregunta abierta.
- Lo que **NO** se hace: envíos, campañas, puntos, perfilado de terceros, decisiones automáticas con efecto
  legal.
- Alineación explícita con AGENTS §13 (minimizar datos, nunca registrar PII en logs) y §10 (aislamiento por
  restaurante).

### 6.2 `crm-segments-sql` (A, codex) — solo lectura

| Archivo | Qué |
|---|---|
| `supabase/migrations/2026120*_customer_segments.sql` (nuevo; tras la migración de la Ola 9) | `app_private.list_customer_segments(p_actor_id uuid, p_request jsonb)` |
| `packages/shared-types/src/customer-segments.ts` (nuevo) | `CustomerSegmentsV1` + parser |
| `packages/shared-types/src/customer-segments.runtime.test.ts` (nuevo) | Contrato |
| `supabase/tests/customer_segments_invariants.sql` (nuevo) | Invariantes |
| verificador SQL + `ci.yml` | Igual que el resto |

Contrato:

```ts
interface CustomerSegmentsV1 {
  readonly schemaVersion: 1;
  readonly restaurantId: string;
  readonly branchId: string | null;       // null = todo el restaurante, solo con permiso de restaurante
  readonly from: string; readonly to: string;   // periodo de análisis (días locales)
  readonly currency: string; readonly timeZone: string;
  readonly items: readonly {
    readonly customerId: string;
    readonly displayName: string;
    readonly segment: 'new' | 'recurring' | 'inactive';
    readonly ordersCount: number;          // pedidos pagados en el periodo
    readonly spentMinor: number;           // suma de ordersPaid.amountMinor (sin propinas)
    readonly averageMinor: number | null;  // misma fórmula del día
    readonly lastPurchaseAt: string | null;
    readonly dominantChannel: 'table' | 'counter' | 'takeout' | 'delivery' | null;
    readonly phone?: string;               // solo con customers.read (ver reglas)
  }[];
  readonly totalsBySegment: readonly { readonly segment: string; readonly customers: number }[];
  readonly nextCursor: string | null;      // paginación por cursor; límite por defecto 50, máximo 200
}
```

Reglas:

- **Definición de segmento (propuesta; el ADR la confirma):** `new` = primer pedido pagado dentro del periodo y
  sin pedidos previos; `recurring` = ≥ 3 pedidos pagados en el periodo (umbral configurable en la solicitud,
  mínimo 2, máximo 20); `inactive` = tuvo pedidos pagados en los 180 días previos al periodo y ninguno dentro
  de él. Un cliente sin pedidos nunca aparece. Cada cliente cae en **exactamente un** segmento (precedencia
  `new` → `recurring` → `inactive`), y `totalsBySegment` suma exactamente `items` sin paginar.
- **Fórmulas ya existentes:** `spentMinor` y `averageMinor` salen de los mismos importes de órdenes pagadas
  que el resumen diario (`amount_minor` sin propinas, no `salesMinor`); mismo redondeo medio hacia arriba.
- **Aislamiento:** filtra por `restaurant_id` del actor y por sucursal permitida; un cliente de otro
  restaurante nunca aparece (prueba obligatoria con dos restaurantes sintéticos).
- **PII mínima:** nombre visible e id siempre; teléfono **solo si** el actor tiene `customers.read` (permiso
  existente en la matriz; confirmar con el spike). El correo y la dirección no salen de esta función.
- **Solo lectura, sin tablas nuevas**, `SECURITY DEFINER`, `search_path = ''`, grants solo a `app_api`.
- Periodo máximo 366 días; `400 REPORT_RANGE_REJECTED`-equivalente con `{from,to,maxDays}`; paginación por
  cursor estable (orden `lastPurchaseAt desc, customerId`).
- El parser falla cerrado (segmento fuera del enum, `averageMinor` incoherente con `spentMinor/ordersCount`,
  totales por segmento que no suman, `phone` presente cuando no debía).

Hecho cuando: tres clientes sintéticos (uno nuevo, uno con 4 pedidos, uno con pedidos solo antes del periodo)
quedan `new`, `recurring`, `inactive`; un cliente de otro restaurante no aparece; el actor sin `customers.read`
no recibe `phone`; `averageMinor` de un cliente con 3 pedidos y 100001 centavos pagados da `33334`; el
verificador queda `status=ok`.

### 6.3 `crm-segments-endpoint` (B, codex)

- `GET /api/v1/customers/segments?from&to&branchId&segment&limit&cursor` en un controlador nuevo
  (`customer-segments.controller.ts`) y servicio propio; **no** se amplía `customer-directory.ts` (ya grande)
  más allá de lo necesario. Resuelve `customers.read`/`reports.read` antes de llamar; `Cache-Control: no-store`.
- Hecho cuando: pruebas de contrato 200/400/403/503 y un test de que la respuesta sin permiso no trae `phone`.

### 6.4 `crm-profile-web` (C, gemini)

- Listado de clientes: filtro por segmento (pasa al servidor, no filtra en cliente), columnas de segmento,
  frecuencia, gasto y última compra; la ficha muestra el mismo resumen del periodo. Sin cálculo en el
  navegador; `—` donde falte dato; paginación por cursor con «cargar más».
- `customer-editor.tsx` es grande (54 KB): **no se refactoriza**; la sección nueva va en un componente aparte
  importado desde la ficha (un escritor por archivo, serializado con cualquier otra tarea que lo toque).
- Hecho cuando: el filtro trae exactamente los clientes del servidor y el pase visual queda limpio en
  1366×800 y 390×844.

### 6.5 Reparto y orden del corte 1 de la Ola 10

| # | Tarea | Nivel | Motor | Fase |
|---|---|---|---|---|
| 1 | `spike-crm-sources` | B | gemini | A (puede correr durante el corte 1 de la Ola 9) |
| 2 | `adr-017-crm` | D | gemini | A (tras el spike) |
| 3 | `crm-segments-sql` | A | codex | B (con el ADR en `main`, aunque sea propuesta) |
| 4 | `crm-segments-endpoint` | B | codex | C (con la migración fusionada) |
| 5 | Tests de dominio de umbrales y de paginación | B | dsh | B |
| 6 | `crm-profile-web` | C | gemini | C |

## 7. Corte 2 de la Ola 10 — consentimiento y preferencias (una sesión; bloqueado por D10-1/D10-2)

### 7.1 `crm-consent` (A, codex)

| Archivo | Qué |
|---|---|
| `supabase/migrations/2026121*_customer_consents.sql` (nuevo) | Tabla `app.customer_consents` + `app_private.record_customer_consent` + `app_private.read_customer_consent_state` |
| `packages/shared-types/src/customer-consents.ts` (+ test) | Contrato |
| `supabase/tests/customer_consents_invariants.sql` | Invariantes |
| verificador + `ci.yml` | Igual |

- Tabla **inmutable**, solo-insertar: `id` (UUID), `restaurant_id`, `customer_id`, `channel`, `state`
  (`granted`/`revoked`), `text_version`, `text_hash`, `actor_id`, `device_id`, `occurred_at`, `received_at`,
  `idempotency_key`, `reason` (obligatorio al revocar), unicidad `(restaurant_id, idempotency_key)`. Sin `UPDATE`
  ni `DELETE` (trigger que lo impide); **la corrección es un nuevo evento**.
- Estado vigente = último evento por `(customer_id, channel)` por `received_at, id`; nunca una columna mutable.
  El resumen por cliente expone `marketingAllowed` (true solo si el último evento del canal es `granted`); un
  cliente sin evento **nunca** aparece como contactable. `occurred_at` del dispositivo no decide el orden.
- Doble envío con la misma `idempotency_key` no duplica el evento. RLS y grants igual que el resto de
  `app_private`; la tabla no se expone por Data API.
- Supresión: la tabla guarda `customer_id`, no PII; si el ADR decide anonimizar, los consentimientos
  permanecen como evidencia sin identidad (no se borran).
- Hecho cuando: otorgar, revocar y volver a otorgar deja tres eventos y el estado vigente es el último; el
  mismo `idempotency_key` repetido no inserta; un `UPDATE` directo falla; un actor de otro restaurante no puede
  leer ni escribir; el verificador queda `status=ok`.

### 7.2 `crm-consent-endpoint` (B, codex)

- `POST /api/v1/customers/:customerId/consents` (cuerpo validado: canal, estado, `textVersion`, `reason`,
  `idempotencyKey`) y `GET .../consents` (estado vigente + historial paginado). Permiso nuevo o existente según
  el ADR/matriz RBAC (si exige permiso nuevo, es una tarea A con prueba de aislamiento y se registra en
  `RBAC_MATRIX_V1.md`).
- Respuestas: `201`/`200` idempotente, `400`, `403`, `404` (cliente ajeno se ve como inexistente), `409` si el
  estado pedido ya es el vigente sin cambio.
- Hecho cuando: contrato HTTP completo y no se registra el cuerpo en logs.

### 7.3 `crm-preferences` (B, codex) — solo si D10-2 = derivar

- Función de lectura (migración **nueva** solo si la ola no tiene ya una; si no, se añade a la del consentimiento
  para respetar «una migración por corte»): productos más pedidos y exclusiones repetidas del cliente, ventana
  de 180 días y `minOrders = 5` (propuestas; las fija el ADR). Sin tabla nueva.
- Hecho cuando: con 2 pedidos no declara preferencia; con 5, sí, y coincide con el detalle del historial; sin
  pedidos no devuelve nada.

### 7.4 `crm-consent-web` (C, gemini)

- En la ficha: estado de consentimiento por canal con fecha y origen, y acción explícita de otorgar/revocar con
  motivo (obligatorio al revocar). **Diálogo accesible del sistema existente**, sin `confirm()` nativo; el texto
  del consentimiento se muestra tal cual y se envía su versión. Historial legible.
- Estados cargando/error/vacío/sin permiso; el cambio se refleja al recargar.
- Hecho cuando: otorgar y revocar quedan en el historial y el pase visual queda limpio en 1366×800 y 390×844.

### 7.5 Reparto y orden del corte 2 de la Ola 10

| # | Tarea | Nivel | Motor | Fase |
|---|---|---|---|---|
| 1 | `crm-consent` | A | codex | A |
| 2 | Pruebas de unidad del mapeo de estado/versión y de errores del cliente | B | dsh | A |
| 3 | `crm-consent-endpoint` | B | codex | B (con la migración fusionada) |
| 4 | `crm-preferences` (si deriva) | B | codex | B (misma migración o sin ella) |
| 5 | `crm-consent-web` | C | gemini | C |
| 6 | Pase visual + smoke | C | gemini | C |

## 8. Puertas y comandos

Por PR (cada tarea): lint, typecheck, test y build del alcance; para SQL, el verificador
`pnpm --filter @super-restaurant/api run` del script existente de `run-branch-day-summary-schema-verification`
ampliado (no uno paralelo); CI verde; revisión cruzada con cero P1; `git diff --check`.

Por migración (§19.6): sonda rollback-only → local desde cero → respaldo schema-only → `--dry-run` exacto →
apply a dev → postcheck de versiones/objetos/grants → segundo dry-run. **Una migración por corte.** Esperado al
arrancar: `lastRemote=20261129000100` y `localMissingInRemote` solo `20260908000100`.

Pase visual: `tools\agentic\local-servers\playwright-live.ps1`, y recordar que el API corre desde
`apps/api/dist` (reconstruir antes de probar).

Pruebas de aislamiento obligatorias (AGENTS §10, §15): dashboard y segmentos con **dos restaurantes** y
**dos sucursales**; consentimientos con un actor de otro restaurante; sin `catalog.read` y sin `customers.read`.

## 9. Riesgos y decisiones que no se reabren

| Riesgo | Mitigación |
|---|---|
| `read_branch_operational_dashboard` hace varias lecturas pesadas y se vuelve lenta | Presupuesto de 300 ms p95; si se excede, se reporta y se decide (cache corta del lado del servicio) en vez de esconderlo |
| `kds_events` no permite medir «creación → listo» por estación | El spike lo detecta; la tarea se reduce a lo medible y lo demás queda como deuda con id |
| La comparación semanal tienta a restar en el navegador | `dash-range-compare` o delta fuera; nunca aritmética en cliente (revisión de diff) |
| Un `viewer` ve dinero que no debía | D9-1 decide; el servidor omite bloques por permiso y el contrato lo declara (`null`), no devuelve ceros |
| Segmentos con definición ambigua | El ADR fija umbrales; la SQL y los tests citan el ADR; cambiar un umbral exige nueva versión del contrato |
| Consentimiento sin envío parece trabajo inútil | Es evidencia barata hoy y cara de reconstruir; la ola no envía nada |
| PII en logs o en respuestas | Lista blanca en logs (`dash-observability`), teléfono solo con `customers.read`, prueba que falla si aparece |
| Dos olas comparten `reports.ts`, `app.module.ts`, `page.tsx` | Serialización explícita por archivo; las olas 9 y 10 no se mezclan en la misma sesión |

Decisiones que no se reabren: el dashboard no cachea en el navegador cifras de dinero; ningún segmento se
persiste; la tabla de consentimientos es solo-insertar; una migración por corte; `DONE` solo con las puertas de
§19.6 y sin tocar «Día operable» sin la prueba del operador.

## 10. Orden recomendado y dependencias

```
Ola 8 corte 2 (XLSX, PDF, filtros)  ──►  Ola 9 corte 1 (datos)  ──►  Ola 9 corte 2 (pantallas)
          │                                                         
          └─ spike-crm-sources y adr-017 (gemini) pueden correr durante el corte 1 de la Ola 9
                                                                      ▼
                                          Ola 10 corte 1 (segmentos) ──► Ola 10 corte 2 (consentimiento)
```

- Total de tareas: Ola 9 = 12 (spike, kpi+cocina, endpoint, sync, observabilidad, compare opcional, web hoy, web
  gerencial, visual, pruebas); Ola 10 = 13 (spike, ADR, segmentos SQL, endpoint, pruebas, perfil web, consent
  SQL, endpoint, preferencias, consent web, visual, pruebas).
- Estimación: 4 sesiones (una por corte). Si algún corte excede dos sesiones o acumula dos P1, se cierra con lo
  verde y lo pendiente pasa a la siguiente con su id.
- Ninguna tarea de estas olas abre trabajo de Ola 11 (personal) ni 12 (rentabilidad); el spike de rentabilidad
  (`spike-profitability-sources`, solo lectura) puede adelantarse por gemini cuando esté ocioso.

## 11. Cierre de cada sesión

HANDOFF, `status.md`, `backlog.json`, `debt.md`, `DECISIONS_PENDING.md`, smoke regenerado si hay UI y el
prompt de la sesión siguiente; preflight READ_ONLY final; sin workers vivos ni PRs abiertos. Si queda trabajo
delegado sin integrar, se dice explícitamente.
