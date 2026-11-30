# Estado del loop

Actualizado: 2026-12-01 (Ola 9 corte 2 y ficha de segmentos en PR; corte 2 de la Ola 10 pendiente)

- **Ola 9, corte 2 + ficha de segmentos (PR #186, fusionado):**
  - `dash-web-today` **DONE**: `/app` deja de redirigir a Mesas y pinta el bloque «Hoy» con el contrato
    `BranchOperationalDashboardV1`; `—` en nulos, vacío real, error `role="alert"` con reintento y tarjeta
    omitida sin `reports.read`; tarjeta de sync reutilizada.
  - `dash-web-manager` **DONE**: `/app/reports/dashboard` con dos columnas (semana en curso lunes–hoy vs anterior
    −7 días) desde `BranchRangeSummaryV1`; viewer/auditor no ven importes; sin delta.
  - `crm-profile-web` **DONE**: sección de segmentos en `/app/customers` (filtro en servidor, resumen del
    periodo, columnas y «Cargar más» por cursor), con `customer-editor.tsx` intacto.
  - **Bug de `main` corregido:** el dashboard devolvía 503 porque `branchTodaySql` leía `app.restaurants` con
    `app_api`; ahora usa `app_private.read_branch_operational_context` y calcula `today` en SQL (sin migración).
  - **Puertas:** web `test`/`lint`/`typecheck`/`build`/`e2e:typecheck` y api `test`/`lint`/`typecheck`/`build`
    en 0; 10 pruebas nuevas de helpers. Pase visual 6/6 en 1366×800 y 390×844, capturas en
    `docs/agentic/visual-2026-12-01/` y smoke `smoke-2026-12-01`.
  - **Desviaciones:** dsh falló sin informe y las pruebas pasaron a gemini. Codex revisó en solo lectura y sus
    dos P1 (comparación de importe y tarjeta de caja con `cash: null`) se corrigieron antes del merge; el P2
    (resumen por cliente en la ficha) queda en deuda. `dash-range-compare` no se aceptó: el delta queda como deuda.

- **Ola 10, corte 1 (datos; PRs #181, #183 y #184):**
  - `spike-crm-sources` y `adr-017-crm` **DONE (#181)**: el enlace real cliente↔pedido es
    `order_fulfillment_snapshots.customer_id` (nullable); los pedidos sin captura confirmada no se pueden segmentar.
    El residual de 1..N−1 pedidos con historial no cae en ningún segmento (P-1 del ADR).
  - `crm-segments-sql` **DONE (#183)**: `list_customer_segments` con `new`/`recurring`/`inactive` según el ADR,
    `averageMinor` con la fórmula del día (`100001/3 = 33334`), cursor estable, teléfono solo con `customers.read`,
    `totalsBySegment` sobre todo el conjunto y benchmark p95 194 ms. **Migración aplicada a dev** con §19.6
    (`dev-migrations-2026-11-30b.md`).
  - `crm-segments-endpoint` **DONE (#184)**: `GET /customers/segments`, 200/400/403/503 y prueba HTTP real.
    `branchId` obligatorio en este corte; la lista de todo el restaurante espera autorización de restaurante.
  - **Pendiente:** `crm-profile-web` (filtro por segmento y resumen en la ficha) y su pase visual.

- **Ola 9, corte 1 (PRs #180, #181 y #182):**
  - `spike-dash-sources` **DONE**: mapa `archivo:línea` de las seis fuentes. `kds_events` permite
    `sent → ready` por ítem y estación con `received_at`; la caja por `shifts[].registers[]` del resumen del
    día; las órdenes abiertas exigen un `COUNT(*) GROUP BY status` propio.
  - `dash-kpi-function` + `dash-kitchen-times` **DONE (#180)**: una migración (`20261130000100`) con
    `read_branch_operational_dashboard` y `read_branch_kitchen_times`, contrato `BranchOperationalDashboardV1`
    y parser cerrado. `viewer`/`auditor` reciben `moneyVisible=false`, importes y caja en `null`; sin
    `catalog.read` el bloque de stock es `null`. Invariantes contra las funciones de origen y benchmark
    p95 84 ms con 5 000 órdenes.
  - **Migración aplicada a dev** con §19.6 (`dev-migrations-2026-11-30.md`): sonda rollback-only (11
    statements), dry-run exacto, apply único, postcheck de funciones/grants/índice e historial, segundo
    dry-run `upToDate=true`. Sin `pg_dump`: Docker sin motor, migración aditiva y estado previo registrado.
  - `dash-sync-health` **DONE (#181)**: `buildSyncHealth` sobre el estado que ya expone el runtime, con el
    aviso de no-líder mandando sobre el resto.
  - `dash-endpoint` **DONE (#182)**: `GET /reports/branches/:branchId/dashboard`, fecha local por
    `app.restaurants.time_zone`, `reports.read` exacto, 200/400/403/503 y `Cache-Control: no-store`.
  - `dash-observability` **DONE (#182)**: log `dashboard.read` con lista blanca de seis campos; la prueba
    falla si alguien añade PII.
  - **Ola 10, corte 1 en curso:** `spike-crm-sources` y `adr-017-crm` **DONE (#181)**. El enlace real
    cliente↔pedido es `order_fulfillment_snapshots.customer_id` (nullable) con `orders` pagadas y `payments`
    capturados; el residual de 1..N−1 pedidos con historial queda fuera de los tres segmentos (P-1 del ADR).
  - **Desviaciones:** codex perdió el ejecutor otra vez y no escribió código en esta ola; dsh se cayó dos
    veces dejando el diff completo. Gemini sostuvo las tareas de datos y API. Diagnóstico: codex 0.163.0 cuelga
    con `workspace-write` en la raíz del repo (funciona en worktree limpio o en solo lectura); ver `LESSONS.md`.

- **Ola 8, corte 2 (PR #178 el API; la web en su PR):**
  - `rep-export-xlsx` **DONE**: `GET /reports/branch-range/export?format=xlsx` genera un libro real con
    `Resumen`, `Por día`, `Canales`, `Métodos`, `Turnos` y `Movimientos`; importes enteros en centavos con
    `moneda` aparte y sin formato de miles; streaming por encima de 2 000 filas.
  - `rep-export-pdf` **DONE**: `format=pdf` con portada (sucursal, rango, zona, moneda y fecha), una tabla
    por día y los totales literales; `pdfkit`, sin navegador headless.
  - `rep-screen-formats` **DONE**: tres botones CSV/Excel/PDF con estado y alerta independientes; el proxy
    de la web reenvía el formato y su `accept` con un guard cerrado.
  - **P1 de la revisión cruzada corregido**: las ramas binarias devuelven `StreamableFile`; un `Buffer`
    plano lo serializaba Express como `{"type":"Buffer","data":[…]}`. Prueba HTTP real con bytes `PK` y
    `%PDF-`.
  - **Pase visual 2/2** (`reports-day.spec.ts`, 1366×800 y 390×844) con descarga real de los tres formatos
    y auditoría de consola/red repetida tras las descargas; capturas en `docs/agentic/visual-2026-11-28/`.
    Las capturas usan `caret: "initial"` porque la inyección de `caret-color` de Playwright provocaba un
    mismatch de hidratación intermitente si la captura ganaba la carrera a React.
  - **Sin migración.** `lastRemote=20261129000100`; nada nuevo que aplicar.
  - **Desviaciones:** codex perdió el ejecutor otra vez (shell colgado, sin diff) y su XLSX pasó a gemini,
    que a su vez había fallado una vez por un backend sin conversación; dsh se cayó dos veces pero dejó el
    diff completo (pantalla, correcciones y PDF). Los tres motores escribieron código.
  - **Corte 2b:** `rep-export-filters` (canal y método en servidor) queda **blocked**; exige migración sobre
    las funciones del día y del rango y no se filtra en el cliente.

- **M1:** cerrado. **M2: cerrado en su alcance técnico.** `o0-purge-wire`, `o0-leader-wire` y
  `o0-device-registry` están fusionados y probados (#138, #147, #148), y la deuda del proxy de sync quedó
  cerrada en #163. Las **puertas humanas** siguen abiertas en `docs/agentic/m2-offline-signoff.md`:
  dispositivo real (mobile/KDS), impresora Bluetooth, ratificación del ASAP 15/30 min y la prueba única
  del operador.
- **M3 inventario: 100 % del alcance fusionado.** `lastRemote=20261129000100` tras aplicar la migración del
  rango con §19.6 (`docs/agentic/dev-migrations-2026-11-29.md`).
- **Ola 8, corte 1 (fusionado en `main` `0cca0a80`, #168–#175):**
  - `rep-range-summary` **DONE (#171)**: `BranchRangeSummaryV1` + parser cerrado y
    `app_private.read_branch_range_summary` que itera el lector del día, suma en SQL y calcula el promedio
    del periodo con la fórmula del día. Invariantes con día vacío en medio, `53333 ≠ 60000`, `100001/3 →
    33334` y 32 días rechazados. Migración aplicada a dev con protocolo completo.
  - `spike-report-tax-sources` **DONE (#168)**: veredicto **faltan datos**; los descuentos no se persisten
    al confirmar, no hay cortesías y el impuesto solo vive como regla de línea. De ahí sale **ADR-015**
    (#172), propuesta bloqueada por las decisiones 4 y 5.
  - `fix-csv-ticket-null` **DONE (#170)**: `averageMinor: null` deja `ticket=` vacío, nunca `ticket=null`.
  - `o7-p3-items-42501` **DONE (#169)**: solo `INVENTORY_ACTOR_FORBIDDEN` es 403; un `permission denied`
    real del motor pasa a 503.
  - `rep-export-range-csv` **DONE (#173)**: CSV del periodo con `fecha` primero y bloque `rango,totales`;
    el archivo diario no cambia.
  - `rep-range-endpoint` **DONE (#174)**: `POST /reports/branch-range` y `GET /reports/branch-range/export`
    con los códigos del export del día y `REPORT_RANGE_REJECTED` con `from`/`to`/`maxDays` siempre presentes.
  - `rep-screen-range` **DONE (#175)**: selector de periodo en `/app/reports/day`, tarjetas del rango,
    tabla por día y descarga del periodo; el detalle del día conserva su vista y su CSV.
  - Pase visual **2/2** (`reports-day.spec.ts`, 1366×800 y 390×844) con consola y red limpias y descargas
    reales de `range-summary_*.csv` y `day-summary_*.csv`; capturas en `docs/agentic/visual-2026-11-28/`.
- **Puertas de la ola:** shared-types `build`/`test` en 0; API `test`, `typecheck`, `lint`, `build`,
  `verify:branch-day-summary-schema:rollback` (`status=ok`, `+2` funciones, `local_cleanup stopped=true`) y
  `test:http:local` **9/9** en 0; web `test`, `typecheck`, `lint`, `build` y `e2e:typecheck` en 0; CI verde
  en #168–#175.
- **Revisión cruzada:** codex revisó el spike (P1 documental corregido), el rango (APROBAR), el CSV
  (APROBAR) y el endpoint (un P1 del cuerpo 400, corregido); las revisiones que no pudieron ejecutar
  pruebas lo declararon y el orquestador corrió las puertas. dsh se cayó dos veces (crash de Bun y watchdog)
  y codex perdió el ejecutor dos veces; la migración y el endpoint pasaron a gemini.
- **Deuda nueva en `debt.md`:** `authorizeBranch` disfraza un `42501` de membresía como 403 (P2); puerto con
  `rangeSummary` opcional; 504 del rango sin prueba propia; envíos/canceladas del periodo sin total en el
  contrato (P3).
- **Puerta humana pendiente:** la prueba única del operador sigue sin registrarse; ninguna fila de «Día
  operable» pasa a DONE. `o5-compras-ui-read` sigue en REVIEW por la cuenta `viewer`/`auditor`.
- **Siguiente:** Ola 8 corte 2 (XLSX, PDF, botones por formato y filtros por canal/método en servidor), ya
  desbloqueado porque el CSV del rango está en `main`. Plan:
  `docs/plans/plan-2026-11-29-ola8-rango-y-formatos.md` §3; prompt en
  `docs/agentic/prompt-siguiente-sesion-2026-11-30-ola8c2.md`.
