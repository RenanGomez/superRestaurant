# Deuda tecnica

Hallazgos P2/P3 y atajos registrados. Se revisa al cerrar cada ola (barrido `debt-p3-sweep`).

**Regla de este fichero:** una entrada vive en **Activa** solo si hoy tiene impacto demostrable o riesgo
de dinero, datos, tenancy o seguridad; cada una lleva dueño y siguiente accion. Lo que ya no aplica o no
tiene impacto operativo pasa a **Archivada** con fecha y motivo (la version completa esta en el historial
de git). Nada se borra sin dejar rastro.

Barrido: 2026-11-26 (Ola 4, nivel D). Las entradas resueltas por los PR de la Ola 4 se marcan con el PR.

## Activa - muerde hoy

### Cierre MVP 1.0 (2026-12-12)
- **P2 — `zod` y `brace-expansion` altos en el CLI de Expo (M-53, 2026-12-12)** — `pnpm audit --prod` los reporta desde `apps/mobile` porque `expo` es dependencia de producción, pero el CLI sólo corre en build/desarrollo, no en el servidor. `zod` está en 3.25.76 y el parche publicado es 4.6.6 (salto de major); `brace-expansion` exige otro salto dentro de `glob`/`minimatch` de Expo. Dueño: mobile/tooling. Acción: subir el SDK de Expo o fijar overrides con `expo export` verde. Impacto: ninguno en el runtime del MVP.
- **P3 — `glob` y `uuid` moderados dentro de `exceljs` (M-53, 2026-12-12)** — la exportación de reportes usa `exceljs`; `pnpm audit --prod` reporta `glob` y `uuid` moderados en su árbol. Dueño: API/reportes. Acción: actualizar `exceljs` cuando publique versiones compatibles o evaluar override con pruebas de CSV/XLSX/PDF. Impacto: bajo (herramienta interna, entradas propias).
- **P3 — `.env.adr010.local` con credenciales reales en el workspace local (M-53, 2026-12-12)** — el archivo está ignorado por `.gitignore` y no aparece en el historial, pero contiene credenciales de desarrollo. Dueño: operación/seguridad. Acción: mover los valores al gestor de secretos del proyecto y rotarlos si el archivo se compartió fuera de la máquina. Impacto: local, no versionado.
- **P2 — J8 descuentos y cortesías queda fuera del MVP 1.0 y no hay comando autorizado (decisión registrada 2026-12-12, M-12)** — no existe `orders.discount.apply` en la matriz RBAC, ni endpoint, ni SQL, ni control en la orden: `apps/web/e2e/journeys/journey-8-discount-courtesy.spec.ts` se salta siempre con motivo y no cuenta como verde. La decisión de alcance ya está en `PLAN_CIERRE_MVP_1.0.md` §1 (J8 diferida = deuda explícita); esta entrada la registra, no la crea. Dueño: dominio + API + caja. Acción: cuando se abra `m1-cov-discounts-courtesies`, añadir el permiso `orders.discount.apply`, su migración con auditoría de actor/sucursal/motivo, reglas de apilado y reversa, y pruebas de dinero y RBAC; entonces se activa la spec. Impacto: el operador no aplica descuentos ni cortesías desde la UI; J1–J7 y J9–J12 no dependen de ello.
- **P2 — Confirmar una pizza entera del catálogo legado (con mitades) devuelve 409 `CAPTURE_CONFLICT` desde la UI (M-13, 2026-12-13)** — con el catálogo sembrado (`variant.fraction.enabled` + grupo de ingredientes), una captura de mostrador con la pizza **entera** agregada desde la hoja de producto pulsa «Convertir captura en orden» y recibe `conflict` aunque el workspace del servidor coincide en versión (2), lease, `attentionStatus: claimed`, canal `counter` y el plan de selección está persistido (runs 49113724921 y 49111901898; el detalle del estado se registró en el error de la spec). La misma captura con **mitad y mitad** (dos sabores + orilla) sí confirma en el run 49116311119. La causa raíz apunta a la materialización de la línea entera cuando el producto conserva la configuración de fracciones legada (la UI permite agregarla y muestra precio, pero el servidor la rechaza). Dueño: dominio/API de captura + UI del configurador. Acción: reproducir con una spec focalizada, decidir si la UI debe exigir sabor/mitades al agregar una línea entera o si el materializador debe aceptar la geometría `whole`, y cubrirlo con prueba de dinero. Impacto: D1 queda cubierta con mitad y mitad; un operador que agregue una entera puede quedar bloqueado al confirmar sin mensaje útil.
- **P3 — `pnpm lint` cuelga en Windows por el shim pnpm→eslint** — el proceso `eslint --max-warnings=0 eslint.config.mjs`
  lanzado por el script raíz no produce salida ni termina (>10 min, CPU ~2 s), mientras el mismo comando con
  `node node_modules/eslint/bin/eslint.js` termina en segundos. `turbo run lint` directo también pasa (11/11, 35 s).
  Dueño: config/herramientas. Acción: en el script raíz, invocar el binario con el Node del proyecto o añadir un
  runner que evite el shim; documentar el workaround en `docs/agentic/NODE.md`. Impacto: la puerta de CI en Linux
  no se ve afectada; sí la reproducibilidad local en Windows.
- **P3 — `local-host` mide DPAPI con un timeout de 30 s que falla bajo carga** — con build, stack y suite en paralelo,
  la prueba real de DPAPI agotó 30 s; aislada tarda 1,3 s. Dueño: local-host/harness. Acción: ejecutar las suites
  que invocan PowerShell con menos concurrencia o elevar el timeout de esa prueba; no relajar la aserción de
  cifrado/descifrado real.
- **P3 — `/ready` sondea la base de datos pero no el proveedor de Auth (hallazgo M-51, 2026-12-12)** — el middleware de
  `apps/api/src/app-setup.ts` ejecuta `select 1` con timeout de 2 s y responde 503 si la base no contesta, pero no
  comprueba el endpoint de Auth de Supabase; una caída sólo de Auth no cambiaría `/ready`. Dueño: API/observabilidad.
  Acción: añadir un sondeo acotado y cacheado del proveedor de Auth (o declarar que la readiness es sólo de base y
  exponer un `/ready/auth` separado) con timeout propio y prueba de 200/503. Impacto: bajo hoy porque los clientes
  fallan cerrados ante tokens inválidos; relevante para orquestadores que reinician el proceso por readiness.

### Continuación 2026-12-01 (auditoría de la Fase 1)
- **P3 — el pase visual intercepta `POST /api/sync/devices` con un 200 falso** — el stack local no siembra
  `app.sync_devices` y la API responde 403 `SYNC_SCOPE_FORBIDDEN`; el spec lo enmascara para no ensuciar la consola.
  Dueño: harness. Acción: sembrar el dispositivo en el stack (roles/grants) en vez de interceptar.
- **P3 — el pase no prueba «sin actividad» en positivo** — con el tope de 5 páginas agotado solo se comprueba que
  «Sin actividad segmentable» no aparece; falta un caso con `--fillers` bajo que lo vea. Dueño: web/harness.
  Acción: segundo cliente sin pedidos con menos de 1 000 segmentables (otra corrida de siembra).
- **P3 — el reintento del spec atrapa cualquier fallo** — `waitForPanelState` reintenta también errores de producto,
  no solo el 429 del límite; podría enmascarar un fallo intermitente. Dueño: web. Acción: reintentar solo si el panel
  muestra el error de carga o la navegación acaba en `/login`, y fallar en el resto.

### Continuación 2026-12-01 (auditoría de la Fase 1)
- **P3 — el resumen de la ficha no deduplica cursores** — si el lector devolviera un `nextCursor` repetido o
  cíclico, `loadCustomerSegmentSummary` volvería a pedir la misma página hasta el tope (5) y acabaría en
  `undetermined`; no hay bucle infinito. Dueño: web. Acción: recordar cursores vistos y cortar como
  `undetermined` (o `error`) al detectar repetición. (Revisión cruzada de #195.)
- **P3 — falta prueba de «cliente en la última página permitida»** — la lógica lo cubre (página 5 con
  `nextCursor` no nulo) pero no hay caso explícito ni de cursor repetido. Dueño: web. Acción: dos pruebas más
  en `customer-segments.test.ts` al tocar ese helper.

### Continuación 2026-12-01 (auditoría de la Fase 1)
- **P2 — el resumen de la ficha pagina en el cliente** — `customer-segment-summary.tsx` recorre hasta 5 páginas
  de 200 (`CUSTOMER_SEGMENT_SUMMARY_MAX_PAGES`) para encontrar al cliente porque
  `GET /customers/segments` y `app_private.list_customer_segments` no filtran por cliente. Con más de 1 000
  clientes con pedidos en el periodo el resumen queda en «No se pudo determinar». Dueño: **CRM**. Acción:
  añadir un filtro `customerId` al endpoint y a la función SQL (nivel A, requiere migración nueva y §19.6);
  entonces el componente pide una sola fila y el tope desaparece. No se abre en este corte.

### Ola 9, corte 2 y Ola 10 ficha (2026-11-30)
- **P3 — tablero gerencial sin delta** — `dash-range-compare` no se aceptó en el corte: `/app/reports/dashboard`
  muestra dos columnas sin diferencia absoluta ni porcentual. Dueño: API/web. Acción: extender el rango con
  `compare=previous` y `delta` entero + `deltaBasisPoints` calculados en el servidor.
- **P2 — la función SQL de segmentos sigue devolviendo importes a viewer/auditor** — el API ya los redacta
  (#189) y el cliente nunca los recibe, pero la ocultación depende de un solo punto y `supabase/tests/
  customer_segments_invariants.sql` solo vigila `phone`. Dueño: API/SQL. Acción: cuando se toque la función,
  añadir `v_money_visible` en SQL (como el dashboard) e invariantes de dinero por rol. Requiere migración.
- **P3 — el primer parse asume `moneyVisible: true`** — `apps/api/src/customer-segments.ts` valida el crudo
  esperando importes; si una migración futura los redactara en SQL, el viewer recibiría 503 en vez de la página.
  Dueño: API. Acción: resolver la expectativa desde el propio registro en vez de fijarla.
- **P3 — `CUSTOMER_SEGMENTS_MONEY_ROLES` duplica los roles del SQL** (`packages/shared-types/src/
  customer-segments.ts` frente a `20261201000100_customer_segments.sql`). Dueño: shared-types/SQL. Acción:
  convertirla en permiso de la matriz (`reports.money.read`) cuando se revise el RBAC, o probar la paridad.
- **P3 — estación de cocina sin nombre** — el dashboard solo trae `stationId`; la tabla muestra el identificador.
  Dueño: API/SQL. Acción: añadir el nombre de estación al contrato cuando exista catálogo de estaciones.
- **P2 — la sucursal de dev no tiene clientes** — **archivada el 2026-12-01:** el pase visual ya no depende de dev;
  `tools/agentic/local-stack` siembra 1 006 clientes segmentables en una sucursal de prueba local y la tabla, «Cargar
  más» y la ficha se verificaron en navegador real (PR #196). El problema de datos de dev (Navojoa sin clientes)
  sigue existiendo pero ya no bloquea ninguna verificación.
- **P3 — la variante visual de solo lectura no es ejecutable** — **archivada el 2026-12-01:** el stack local levanta
  `auditor` con contraseña de fixture y `save-sessions.mjs` guarda `playwright/.auth/readonly.json`; el bloque de
  solo lectura corre (no se salta) y pasa en dashboard (6/6) y clientes (6/6).

### Ola 10, corte 1 (2026-11-30)
- **P3 — `branchId = null` no está expuesto por el endpoint** — la SQL ya soporta la lista de todo el restaurante
  (solo `owner`/`admin`), pero el endpoint exige `branchId` porque no existe una `authorizeRestaurant` en
  `MembershipAuthorizationService`. Dueño: API. Acción: añadir la autorización de restaurante y abrir el parámetro
  con su prueba de aislamiento.

### Ola 9, corte 1 (2026-11-30)
- **P3 — el endpoint añade una consulta para la fecha local** — `apps/api/src/reports.ts` resuelve «hoy» con una
  llamada aparte a `app_private.read_branch_operational_context` (antes leía `app.restaurants`, lo que daba 503
  por permisos; corregido el 2026-11-30) porque la función exige `date`. El plan pedía una sola ida; la lectura
  del dashboard sigue siendo una, pero el request hace dos. Dueño: API. Acción: aceptar `date` ausente en la
  función en una migración posterior y borrar la consulta.
- **P3 — la rama `stockAlerts: null` no es alcanzable con los roles actuales** — todos los roles con
  `reports.read` tienen también `catalog.read`, así que la rama defensiva de la SQL solo se ejerce en el
  parser. Dueño: API. Acción: si se crea un rol de solo reportes, añadir el invariante con ese rol.


### Ola 8, corte 2 (2026-11-30)
- **P3 — maquetación del PDF** — `apps/api/src/reports/export/pdf.ts`: la portada no fuerza salto ni espacio
  después de `Generado:`, así que el primer día empieza pegado a ella, y `renderDay` no comprueba espacio antes
  del bloque encabezado+fila, que puede partirse entre dos páginas. El bloque de totales sí va en su propia
  página. No afecta al contenido ni a los totales. Dueño: API. Acción: `addPage()` tras la portada y `doc.y`
  comprobado antes del encabezado de cada día.
- **P3 — la prueba del proxy web no cubre la ruta** — el guard de formato se movió a
  `report-export.ts` (`isRangeExportFormat`, con prueba de claves heredadas), pero
  `apps/web/src/app/api/reports/branch-range/export/route.ts` sigue sin prueba de 401, `accept` por formato ni
  saneamiento de cabeceras. Dueño: web. Acción: prueba de la ruta con `NextRequest` y un `fetch` doble.
- **P3 — la revisión del API no pudo ejecutar build ni test** — gemini entró en solo lectura y solo corrió
  `typecheck` y `lint`; además el XLSX lo revisó la misma familia que lo escribió. Las puertas (build,
  typecheck, lint, test 11/11 y la prueba HTTP nueva) las corrió el orquestador. Dueño: orquestador. Acción:
  en briefs de revisión, permitir explícitamente `build`/`test` cuando el revisor tenga el árbol limpio.


### Ola 8 (2026-11-29)
- **P2 — `authorizeBranch` disfraza un `42501` de la búsqueda de membresía como «no autorizado»** —
  `apps/api/src/auth/membership-authorization.ts:56-60` captura **cualquier** error de
  `findActiveMembership` y lanza `ScopeAuthorizationRejectedError`. Si se retira el grant de
  `app_private.find_active_branch_membership`, **todos** los endpoints responden 403 en vez de 503 y el
  fallo de infraestructura se lee como falta de permiso. Detectado por la revisión de `rev-ola8-api`
  (PR #169); se clasificó P2 y no P1 porque no lo introduce ese diff y vive en `auth/` (nivel A, todos
  los endpoints). Dueño: API/auth. Acción: distinguir `42501` del motor en el lookup (503) del rechazo de
  negocio, con prueba por endpoint o en el propio servicio.
- **P3 — la revisión de `rev-ola8-api` no pudo ejecutar pruebas** — codex entró en solo lectura y no pudo
  hacer checkout de las ramas, así que su evidencia fue solo `rg`. Las puertas de #169 y #170 las corrió
  el orquestador (27/27 y 7/7, typecheck/lint en 0). Dueño: orquestador. Acción: en briefs de revisión,
  pedir explícitamente `git show <rama>:<archivo>` en vez de checkout, o revisar en un worktree aparte.
- **P3 — `averageMinor: undefined` explícito y mensajes parecidos a `INVENTORY_ACTOR_FORBIDDEN`** — la
  clasificación exige coincidencia exacta y no hay prueba de un mensaje que lo contenga
  (`"INVENTORY_ACTOR_FORBIDDEN extra"`). Dueño: API. Acción: añadir el caso a `items.test.ts` y
  `csv.test.ts` cuando se toquen otra vez.
- **P3 — `BranchDaySummaryPort.rangeSummary` es opcional** — para no romper los dobles de prueba que solo
  implementan `daySummary`, el puerto declara el método con `?` y el servicio responde 503 si falta. Una
  implementación futura podría omitirlo y compilar. Dueño: API/reportes. Acción: cuando todos los dobles
  implementen ambos métodos, volverlo obligatorio y quitar el guard.
- **P3 — el 504 del export del rango no tiene prueba propia de timer** — comparte el helper `exportCsv` con
  el export del día (ya probado) y solo se cambia la carga. Dueño: API/reportes. Acción: probar el
  `Promise.race` con temporizadores simulados cuando se toque otra vez.
- **P3 — el export del rango no prueba la autorización real por sucursal y rol** — el 403 se cubre con el
  doble del servicio; el guard y `authorizeBranch` ya tienen sus propias pruebas en el export del día.
  Dueño: API/reportes. Acción: añadir un caso con `principal` de otra sucursal cuando el doble permita
  ejercitar `MembershipAuthorizationService`.

### Ola 7 (2026-11-28)
- **P2 - el mismo `42501` sigue mapeado a 403 en movimientos, compras, recetas y costos** - solo
  `inventory/items.service.ts` distingue `INVENTORY_ACTOR_FORBIDDEN` del `permission denied` real; en los
  otros cuatro servicios un grant retirado se presenta como "no autorizado". Dueño: API/inventario.
  Accion: replicar el helper de `items.service.ts` con su prueba por servicio.
- **P3 - errata del plan §2.1 en la columna `zona` de `cancelaciones`** - el plan trae `y` en esa celda;
  se implementa `summary.timeZone` (decision registrada en HANDOFF 2026-11-28). Dueño: orquestador.
  Accion: corregir el plan en la proxima edicion para que el documento y el codigo digan lo mismo.
- **P3 - la fila `turno` del CSV deja `importe` vacio** - el contrato no expone fondo a nivel de turno
  (`openingFloatMinor` vive en cada caja). No se inventa `0`. Dueño: SQL/reportes. Accion: si se quiere el
  fondo del turno, exponerlo en `BranchDaySummaryV1` con su migracion; mientras tanto la celda queda vacia.
- **P3 - `sql-average-ticket` obliga a tocar el verificador del resumen** - el verificador
  `verify:branch-day-summary-schema:rollback` solo probaba la candidata de 20261007000500; aplicar la
  migracion nueva despues exige editar un archivo de operaciones. Dueño: API. Accion: si aparece otra
  migracion del resumen, parametrizar la lista de candidatas en vez de encadenar aplicaciones.

### Dinero y operacion
- **P2 · validacion de montos en zonas/entrega (`m3-rev-zonas`)** — `20261123000500` no valida
  incondicionalmente la paridad de moneda de `capture_delivery_manual_fees` y `frozen_quote` contra
  `p_order->>'currency'`, y `deliveryCharge.amount.amountMinor` se compara con `::text::numeric`
  (acepta `2500.0`, puede lanzar 22P02). Dueño: siguiente ola de SQL. Accion: `jsonb_typeof = 'number'`
  + regex de entero + paridad de moneda en la misma migracion con sus invariantes.
- **P3 · `transfer_out` puede dejar el almacen origen en negativo** — no hay guarda. Dueño: producto.
  Accion: decidir bloquear o alertar antes de la UI de conteo; si se bloquea, migracion con invariante.
- **P3 · `list_inventory_movements` devuelve `recipe_version_id = null` siempre** (`20261126000800`
  fija `null::uuid`). La trazabilidad vive en `app.inventory_consumptions`. Dueño: siguiente ola de
  inventario. Accion: migracion que una ambas tablas o retirar el campo del contrato.
- **P3 · `CashMovement`/reabrir turno con cruce de medianoche en caja mobile** — el selector usa la
  fecha de hoy y puede no ver el turno abierto. Dueño: mobile. Accion: usar la fecha de apertura de
  `state.shift` y prueba de cruce.
- **P3 · `transfer_out`/`receive` de compras sin asercion de `EXECUTE` negativa para
  `public/anon/authenticated/service_role`** — la tienen movimientos, no almacenes ni compras. Dueño:
  siguiente migracion de inventario. Accion: completar las aserciones en `inventory_*_invariants.sql`.

### Tenancy, permisos y sync
- **P2 · el proxy de sync valida `body.scope` contra la cookie, no cada evento** — un evento con
  `restaurantId`/`branchId` distintos depende de que el API responda `PUSH_SCOPE_VIOLATION`.
  Dueño: sync. Accion: validar por evento en el proxy o documentar la dependencia con prueba.
- **P2 · pruebas de conflictos de sync debiles** (`two_devices_add_lines`, `cancel_vs_kds_preparing`,
  `concurrent_same_line_edit`, sin push HTTP real hacia `manual_review`) y
  `test:sync-conflicts:local` fuera de CI. Dueño: sync. Accion: llevar la suite a `pg-verify` y añadir
  un push HTTP que produzca `manual_review`.
- **P3 · RBAC duplicado en SQL (PR #131)** — la lista de roles con `catalog.read` de
  `20261126001400_inventory_purchasing_reads.sql` copia `apps/api/src/auth/rbac-policy.ts`. Dueño:
  inventario. Accion: cuando cambie la matriz, cambiar la migracion; considerar una prueba que compare
  ambos conjuntos.
- **P3 · comentarios «manage-only» desactualizados en la BD (PR #131)** — **cerrado**: la migración
  `20261126001500_inventory_purchasing_read_comments` (#142) se aplicó a dev con el protocolo §19.6 y los
  tres comentarios ya describen `catalog.read`.
- **P3 · `INVALID_SCOPE` sigue en la ruta de revocación** — **cerrado** en #153: `classifyRejection` le da
  su propio código y, al no estar en `SYNC_REVOCATION_CODES` ni en `SYNC_RECOVERABLE_REJECTION_CODES`, el
  motor lo aplica como rechazo terminal del evento con el scope activo. Prueba de los cinco códigos.
- **P3 · falta prueba de `SyncMergeExecutor.execute()` con un scope mal formado** (revisión de #153) — la
  prueba cubre `classifyRejection` en unidad, no el camino completo del ejecutor. Dueño: sync. Acción:
  ejecutor con doble de base y evento con `restaurantId` inválido, esperando `rejected` + `INVALID_SCOPE`.
- **P3 · `correlationId` por evento, no por petición de push** — cada ejecución genera un `randomUUID`
  propio; sirve para trazar evento a evento pero no agrupa el batch. Dueño: sync. Accion: propagar el
  id de la petición y conservar el del evento en el detalle.
- **P3 · `items.service.ts` mapea cualquier `42501` a 403** — un fallo real de privilegios se presenta
  como "no autorizado". Dueño: API. Accion: distinguir por `message` acotado cuando exista un segundo
  42501.
- **P3 · `list_inventory_*` exige membresia pero no `catalog.read` en SQL** (movimientos/recetas) —
  el API lo frena antes. Dueño: SQL. Accion: mover la matriz a SQL como en compras si aparece otro
  consumidor.
- **P3 · `sync_review_event_facts` y commands sin RLS ni triggers de inmutabilidad;**
  `sync_read_reviews` sin paginacion; cursor sin `deviceId` y con expiracion fija de 30 dias. Dueño:
  sync. Accion: cerrar en la ola de auditoria de seguridad (M6).
- **P3 · rechazos `AUTH_REVOKED`/`DEVICE_REVOKED` del sync solo se registran parcialmente** y un token
  se verifica por evento (N por push). Dueño: sync. Accion: cachear la verificacion por push y añadir
  asercion de log estructurado.

### Pruebas visuales y e2e
- **P2 · `offline-kds.spec.ts` puede dar verde falso (`o0-rev-visual`, 2026-11-26)** — no usa
  `expectFinalRoute`/`assertBranchState` (`apps/web/e2e/visual/offline-kds.spec.ts:27-32`), asi que una
  redireccion a `/app` o `/login` deja el caso en verde. Dueño: pruebas visuales. Accion: usar el helper
  de ruta final y assertar el estado de sucursal.
- **P3 · `networkidle` con `catch` silenciado** en el mismo spec: puede fotografiar un shell de carga.
  Dueño: pruebas visuales. Accion: anclar a un elemento de datos y fallar si no aparece.
- **P3 · `assert-ui.ts` cuenta 404/501 de `/api/sync/*` como fallo de red** (backend sin desplegar),
  `accessibleName` ignora `img alt`, hay un `mkdirSync` redundante, `focus-visible` solo examina el
  primer Tab, y los insets no-`px` se leen como 0. Dueño: pruebas visuales. Accion: ajustar el helper y
  añadir los casos limite que faltan (44×43, 43×44, inset en `rem`, `::after`, control `static`).

### Offline, dispositivos y configuracion
- **P2 · la pestaña Compras queda vacia para `viewer`/`auditor` (PR #131)** — **cerrado** en #152: los
  `useEffect` cargan con `canRead` (`catalog.read` vía la matriz de `shared-types`) y solo las acciones de
  escritura siguen detrás de `catalog.manage`. Falta la pasada visual con una cuenta viewer/auditor.
- **P2 · `verify:capture-schema:rollback` cae en modo remoto con argumentos extra** — **cerrado** en #154:
  `parseCaptureVerificationMode` acepta exactamente `--local-disposable-only` o `--remote-only` y rechaza
  el resto antes de leer configuración o conectar; la revisión de codex encontró un P1 en el comando del
  runbook (`argv` de `node -e`) y se corrigió en la misma rama.
- **P3 · el pase visual de inventario escribe siempre en `visual-verify-2026-11-26`** —
  `apps/web/e2e/visual/inventario.spec.ts:12` fija la carpeta, así que una corrida nueva sobrescribe las
  capturas de la anterior y no se distingue evidencia. Dueño: pruebas. Acción: carpeta por fecha de
  corrida (`visual-verify-<hoy>`) como ya hace la spec de KDS offline.
- **P3 · `CUSTOMER_ADAPTER_VERIFICATION` tambien se lee en modo local** (corrida no hermética) y
  `docs/architecture/P2_MULTICHANNEL_CAPTURE_SLICE.md:7` sigue documentando el verificador como remoto.
  Dueño: verificadores. Accion: ignorar la variable en local y actualizar el doc.
- **P3 · identidad de dispositivo: un id ajeno omitido no se detecta** — la traza es opcional en el
  contrato, así que un cliente que no envíe `deviceId` no se valida. Dueño: inventario. Acción: si se
  quiere cerrar del todo, exigir la cabecera/campo en la próxima revisión de contrato (rompe clientes).
- **P2 · `SYNC_CURSOR_SECRET` de produccion** — rotarlo invalida cursores. Dueño: operacion.
  Accion: definirlo (>=32) antes de desplegar y documentar la rotacion en el runbook.
- **P2 · `registerId = deviceId` en el cobro mobile** — no descubre ni permite elegir otra caja abierta
  de la sucursal. Dueño: mobile. Accion: seleccion de caja abierta o apertura controlada.
- **P3 · `FRACTION_DIGITS` duplicada** en `apps/mobile/src/money.ts` frente a
  `apps/web/src/lib/money-scale.ts`. Dueño: shared-types. Accion: consolidar una tabla por codigo ISO.
- **P3 · mobile offline sin verificacion en dispositivo real** — banner, cola, SQLCipher y
  `navigator.onLine`. Dueño: Emmanuel (puerta humana). Accion: emulador/dispositivo antes de prometer
  offline en mobile.

### Observabilidad y herramientas
- **P3 · `correlationId` solo en la linea de acceso HTTP** — no se propaga entre capas. Dueño: api.
  Accion: AsyncLocalStorage + prueba de concurrencia antes de depender de correlacion transversal.
- **P3 · rate limit sin cuota compartida ni por cuenta** — contadores en memoria por proceso; Auth de
  Supabase cubre credenciales; `x-forwarded-for` solo se confia con la cadena de proxies declarada.
  Dueño: operacion. Accion: almacenamiento compartido y despliegue exacto de `RATE_LIMIT_*`.
- **P3 · auditor visual: `insetsFromPseudo` no comprueba bloque contenedor, overflow ni oclusion.**
  Hoy todos los `FieldHint` son `relative`. Dueño: pruebas visuales. Accion: comprobar el bloque
  contenedor antes de ampliar el uso de pseudo-elementos.
- **P3 · `warehouseSaved` recarga toda la lista** y puede sustituir una lista valida por el panel de
  error. Dueño: UI inventario. Accion: parchear la fila guardada en estado.
- **P3 · `isDefault` obligatorio sin bump de contrato** — API y web deben desplegarse juntos; un bundle
  cacheado invalida la lista completa (`exactRecord`). Dueño: contratos. Accion: versionar el contrato
  al proximo cambio de inventario.
- **P3 · sin `CHECK (not (is_default and not active))`** en almacenes; el invariante depende del
  envoltorio y del indice parcial. Dueño: SQL. Accion: añadirlo en la proxima migracion de almacenes.
- **P3 · `storageState` de Playwright dura ~1 h y el pase visual rota el refresh token** — usar
  `tools/agentic/local-servers/refresh-e2e-session.mjs` antes de cada corrida; si responde
  `refresh_rejected`, login manual. Dueño: operacion de pruebas. Accion: documentado en runbook.
- **P3 · sandbox de dsh** — no lee/escribe fuera del repo y rechaza `$env:TEMP`; worktrees en
  `.harness/worktrees`. Dueño: harness. Accion: briefs con "no escribas fuera del repo" en la primera
  linea (aplicado).
- **P3 · verificador de impresion Bluetooth (#42)** — `declare function setTimeout` manual, backoff
  fijo 3×100-200 ms y error de conexion sin causa; sin impresora fisica. Dueño: impresion. Accion:
  usar tipos node, backoff configurable y registrar la causa; probar con equipo real.
- **P3 · `list_inventory_recipes` no filtra por `modifier_id`** y el parser acepta ULID y cantidades sin
  tope (SQL exige UUID y <=9 digitos). Dueño: inventario. Accion: alinear parser y SQL.
- **P3 · journey E2E no puede despublicar una receta** — si el producto nunca tuvo receta activa, deja
  la suya publicada. Dueño: inventario. Accion: endpoint de despublicacion o fixture por `runId`.
- **P3 · `deviceId` de recepcion en el cuerpo (no como `x-device-id`)** — inconsistente con
  movimientos. Dueño: inventario. Accion: unificar en la proxima revision de contrato.

## Archivada — sin impacto (2026-11-26)

- **2026-11-26 · P2 identidad de dispositivo por equipo** — resuelto en `o0-device-registry`: el id de
  inventario se deriva por actor (mismo hash que el sync), el panel lo registra antes de escribir y el
  API valida `sync_device_state` en movimientos y recepción (`403 INVENTORY_DEVICE_REJECTED`).
- **2026-11-26 · P2 `ACTOR_MISMATCH`/`DEVICE_UNKNOWN` emitidos como revocación** — resuelto en #141:
  cada causa viaja con su código (`SYNC_RECOVERABLE_REJECTION_CODES`), el motor la trata como reintento
  con backoff y el puente vuelve a registrar el equipo; los financieros pendientes ya no van a
  `manual_review` por una causa recuperable.
- **2026-11-26 · P1 purga offline sin llamador de producción y `purgeReplica` rechazando `STORAGE_LOCKED`**
  — resuelto en #138: `sign_out` y `auth_revoked` aplican `decideOfflinePurge`; la revocación bloquea,
  purga la réplica con `allowLocked` y libera el sello sobre la evidencia retenida. `purge()` ya no
  encola un borrado entre pestañas.
- **2026-11-26 · P2 líder de sync sin consumidor productivo y seguidor sin timeout** — resuelto en #138:
  `runtime-sync-runner` abre el puente solo en el líder, el seguidor resuelve con timeout y explica el
  motivo, y la pérdida del lock descarta el motor y reintenta con la misma idempotency key.
- **2026-11-26 · P2 spec visual de KDS offline con falso verde** — resuelto en #139: ruta y sucursal
  reales, `networkidle` sin `catch` y casos límite del auditor por eje.
- **2026-11-26 · P2 verificador historico de grupos compartidos** — resuelto en PR #130 (fixture
  `begin;/commit;` + copias pineadas pre-`20261102000100`).
- **2026-11-26 · P2 verificador historico de Capture** — resuelto en PR #130 (modo local desechable +
  fixture pineado previo a `20260917000100`).
- **2026-11-26 · P1 release purgaba evidencia financiera rechazada** — resuelto en #132: `release()`
  retiene el almacén mientras quede algo que el motor no pueda compactar; prueba con `cash_collect`
  rechazado.
- **2026-11-26 · P1/P2 purga de scope conservaba cursor y podía borrar otro scope** — resuelto en #133:
  el scope purgado queda `resync_required` con cursor nulo, outbox intacto, y el wipe total exige que no
  quede nada en ningún scope.
- **2026-11-26 · P2 `deviceId` de recepción en `sessionStorage`** — resuelto en #134: persistencia por
  perfil con helper puro; la validación contra el registro queda como `o0-device-registry` (la función
  `app_private.sync_device_state` ya existe y está concedida a `app_api`).
- **2026-11-26 · P2 `o0-wire` (cableado de pruebas de la Ola 0)** — cerrado en #85; el líder productivo
  pasa a `o0-leader-wire`.
- **2026-11-26 · P3 `lists` de compras con `catalog.manage`** — cerrado en #131 junto con la migración.
- **2026-11-26 · P2 `app_api` con `EXECUTE` en `inventory_record_movement`** — cerrado en #122 con
  `inventory_record_manual_movement`.
- **2026-11-26 · P3 `items.module.ts` huerfano** — eliminado en #115.
- **2026-11-26 · P3 filas de prueba con `' cebolla '`** — el seed violaba `btrim(name)` desde el
  catalogo base; corregido en PR #130.
- **2026-11-26 · P2/P3 de #62 (lider entre pestanas, purga, `keyVersion`, AAD, timeout de transporte)**
  — resueltos en #73, #74 y #77.
- **2026-11-26 · P2 de #66 (carrera `!alive`, ruta resume/locked)** — resuelto en #75.
- **2026-11-26 · P2 de #70 (carrera release/commit, actor ajeno, tamano, timeout, headers)** —
  resueltos en el propio #70; queda solo la validacion por evento (activa).
- **2026-11-26 · P3 foco explicito en chips de zonas y copy de `customer-editor`** — sin impacto
  operativo; se recoge al unificar el patron de dialogos y al tocar ese editor.
- **2026-11-26 · P3 modales de atajos/captura sin `trapFocusIndex`** — se recoge con el helper de
  dialogos y `inert` (tambien pendiente como P3 de UI de inventario).
- **2026-11-26 · P3 `node-test-shims.d.ts` en el tsconfig de build** — solo afecta a tipos de prueba.
- **2026-11-26 · P3 smoke E2E limitado a `/health` y `/login`** — superado por los journeys (13) y el
  pase visual 12/12.
- **2026-11-26 · P3 pruebas KDS de idempotencia/IO y `clearKdsCache`** — cubierto por el motor de sync y
  el journey; se reabre si aparece un fallo de campo.
- **2026-11-26 · P3 `bootstrapTransactionalHttpApp` duplica `bootstrapHttpApp`** — duplicacion de arnes
  sin impacto en producto.
- **2026-11-26 · decision rechazada de conceder DML directo a `app_api`** — registro historico; prevalece
  ADR-013 §13.
- **2026-11-28 · P2 Ola 7 `csv.ts` escribe `ticket=null`** — `averageTicket` solo trata `undefined`; el SQL
  devuelve `null` con cero órdenes pagadas. Se cierra con `fix-csv-ticket-null` (Ola 8, tiempo A).
- **2026-11-28 · P3 el resumen del día recorta a 50 turnos sin bandera** — `limit 50` en
  `20261007000700`; ni el día ni el rango avisan. Abrir tarea si un restaurante supera 50 turnos al día.

## OL Ola 0 (revisión cruzada de spikes)

- P2 spikes/operable-local/OL-S1/run.ps1 y OL-S2/apply.mjs: borrado recursivo de directorio fijo sin guarda de identidad; añadir marcador antes de borrar.
- P2 OL-S2: repetir con migraciones propias de GoTrue (sin shim auth.users) dentro de OL-22.
- P2 OL-S4 vs OL-60-research: alinear versión de Caddy en OL-60.
- P2 OL-60-research: preservar comandos/salidas de hashes y licencias.

## OL-11 (revisión 2026-12-01)
- P3: con `servername` = IP (127.0.0.1/::1) Node emite advertencia SNI; omitir servername para IPs y dejar `checkServerIdentity`.
- P3: `DATABASE_EXPECTED_HOST` acepta etiquetas numéricas y "localhost." con punto final.
- P2 (#204): campos nuevos de ApiConfig deberían ser requeridos; `trustProxyHops` aún sin consumidor (OL-16).

## crm-consent (revisión 2026-12-01, migración aplicada)
- P3: `record_customer_consent` en replay devuelve el estado actual, no el evento original.
- P3: no hay verificación en base de datos del hash del texto contra el catálogo (`text_hash` solo se valida en el contrato TS).
- P3: el historial expone `actorId`, `deviceId` e `idempotencyKey` a los roles con `customers.read`.
- P3: sin decisión sobre borrado de datos personales con `on delete restrict` en la tabla inmutable.
- P3: las pruebas de update/delete/truncate capturan cualquier 42501; comparar el mensaje `CUSTOMER_CONSENTS_IMMUTABLE` para no pasar por falta de GRANT.
- P3: la paginación no cubre el desempate por `id` con `received_at` igual ni un cursor mal formado.

## OL-12e / #215 (2026-12-02)
- P2 verify.mjs:229: si `config.warn` lanza dentro del `finally`, oculta el error original; proteger la emisión del aviso.
- P2 verify.test.mjs:349: falta prueba que fuerce el fallo de restauración de NOCREATEROLE y compruebe que se conserva el error original.
- P3 PLAN.md:188 cita `00-bootstrap.sql`; debe citar 00a/00b/01.
- P3 `sr_api` se crea LOGIN sin contraseña: OL-20/OL-21 deben probar que el instalador la asigna.
- Requisito OL-21: ejecutar 00b tras las migraciones de GoTrue (si no, supabase_auth_admin conserva CREATEROLE).

## OL-23 / #212 (2026-12-02)
- P2 processes.ts:132: un valor JSON sensible que es objeto o arreglo se redacta solo hasta la primera coma; el resto puede llegar al log (tercera ronda; pasa a deuda por §19.3).

## OL-21 / #217 (init.ts)
- P2: certificado servidor dura 825 días sin renovación ni chequeo de expiración al arrancar (verify-full rompería PG/GoTrue). Tarea futura: rotación/chequeo.
- P3: `ca/root.key` en disco además del blob DPAPI y CA sin nameConstraints; `icacls` quita herencia (verificar que el servicio PG corre como el mismo usuario; sin prueba real en Windows); mensaje distinto si queda un postmaster vivo de una ejecución anterior.

## OL-21d / #217 (init.ts lock) - ronda 3+, decide el orquestador (§19.3)
- Corregido en f479ec0d: TOCTOU del reclamo del lock (rename atomico, release solo con pid propio).
- P2 residual (codex lo marco P1, reviewer P2): en la rama de restore tras un rename erroneo hay una ventana con 3 procesos donde un tercero puede ganar el lock; init es interactivo y raro. Arreglo: lock auxiliar .init.lock.claim con wx antes del rename.
- P3: release es read-then-rm no atomico; el test de carrera usa el mismo pid; claimedPid!==holderPid asume pids no reutilizados; pid reutilizado mantiene el lock (falla cerrado).

## Ola 12-14 (2026-12-03) — Operable local

- **OL-28 autostart (P2):** `autostart.ts` guarda el valor de `standby-timeout-ac` pero no el id del plan de energía (si el usuario cambia de plan se restaura en el equivocado); si `powercfg` aplica y el proceso falla/agota tiempo se borra el estado previo; el redondeo s→min no restaura valores no múltiplos de 60. P3: fallo de rollback descartado.
- **OL-24 Caddy (P2):** prefijo `/kds/`: el HTML del KDS usa rutas absolutas y `/config.json` cae en el proxy del API; el plan sirve KDS en :8445. Sin ejecución real de Caddy.
- **OL-25 backup (P3):** `*.dump.invalid` no se rotan; `verifyRestore` en base viva puede dar conteos distintos si hay escrituras entre captura y dump; fallback `copyFile` sin hard links (FAT) no probado; rotación externa sin prefijo propio.
- **OL-16 (P3):** `client-ip.ts:58` recursión `::ffff:`; `authentication.ts:130` lee `process.env.DEPLOYMENT_MODE` directo; falta caso `"*"` en config.test.ts.
- **OL-13 (P2/P3):** cualquier 422 → AUTH_USER_ALREADY_EXISTS; sin reintento con findUserByEmail tras carrera; BOM; tope de paginación.
- **OL-22 (P3):** falso positivo en BEGIN ATOMIC; sin prueba contra PG real; filas sin checksum rechazadas por diseño.
- **Verificación pendiente:** visual de `/estado` (OL-26); OL-70 y OL-24 sin build/ejecución real.

## Ola 15 (2026-12-03) — OL-63, OL-71, OL-60 (fusionados #228, #226, #227)

- **OL-63 update (P2):** la comparacion de `current` debe ser sin distinguir mayusculas (`Current`/`CURRENT` colisiona con la junction `app\current` en Windows). P2: si falla el health tras migrar, se restaura el backup pre-update y se pierden las escrituras de esa ventana (documentar en runbook); `restoreBackup`/junction/descarga reales los cablea OL-29 y siguen sin probarse. Fallback: implementer-claude (codex sandbox colgado, gemini ocupado por crm-consent-web).
- **OL-71 compose (P3):** `.env.example` con placeholders `change-me-*` arrancan sin editar (apply.mjs deberia abortar si un secreto empieza por `change-me`); tags `gotrue:v2.198.0`/`caddy:2.11.9` sin `docker manifest inspect`; sin `up` real (lo cubre OL-73); gotrue sin healthcheck de compose.
- **OL-60 lock (P3):** MAX_BYTES solo al recibir datos (sin Content-Length); allowlist `github.com` amplia (mitigado por hash fijo); gotrue sha256 null: `--all` falla hasta construir desde fuente con Go.

## Ola 16

### OL-61 (bundle, #231) — P2
- `--force` borra `out` antes de construir (pierde el bundle previo si falla) y `--out` no está acotado (`--out . --force`). Construir en staging, rechazar `out` que contenga `sources`/`root`, y recién después rotar el viejo.
- `--fetch-runtime` deja .zip/.tar sin extraer en `runtime/` y no valida `RUNTIME_PARTS`; resolver en OL-64 o fallar explícito.
- `copyEntry` desreferencia symlinks sin comprobar que salgan de `sources`/`runtimeSrc`.
- P3: `scanForbidden` salta `node_modules` y recorre `runtime/`; `scanDevModules` es lista fija; `parseArgs` no valida opciones sin valor.

### OL-29 (cableado, #230) — P3
- `redactSecrets` no se aplica a stdout del CLI; backslash cosmético en rutas de ayuda.

## Ola 17

### OL-73 (compose smoke, #234) — P2/P3
- P2: `/access/branch` sube a 1200/min por actor porque el nav usa `prefetch` y cada render de servidor llama `POST /access/branch`; reducir el prefetch o cachear la selección de sucursal por sesión. Capturas siguen en 60/min.
- P2: el cliente llama `POST /api/sync/devices` y el API responde 404 (ruta inexistente); alinear contrato.
- P3: `upload-artifact@v4`; volcado duplicado de logs; comentario `SR_HTTPS_BIND`; paquetes workspace copiados en el Dockerfile sin deps propias; el generador de secretos de local-host podria faltar `SYNC_CURSOR_SECRET`; arranque gotrue/init con errores SASL transitorios.
- Revisión cruzada de OL-73i/k (dsh) pendiente por cuota de gemini; el cambio es solo e2e + un límite de tasa con test.

### OL-63 (#233) — P3
- La actualización no limpia directorios de versión antiguos.

## OL-30b (#237) · revisión Sonnet, 0 P1
- P2: compensación Auth traga el fallo de `deleteUser` (`local-setup.controller.ts`): usuario huérfano y reintento con 409 permanente. Pendiente: log `LOCAL_SETUP_COMPENSATION_FAILED` (solo ownerId), reutilizar dueño huérfano, pruebas.
- P2: `app.module.ts` mapea todo 422 de GoTrue a «dueño ya existe»; debe distinguir `email_exists` de contraseña débil/email inválido.
- P3: endpoint `@Public` solo protegido por loopback + rate limit; no valida `Host`/`Origin` (DNS rebinding). Considerar token de setup.
- P3: tras puerto publicado en Docker `remoteAddress` no es loopback (403 posible en OL-73/OL-33): verificar.
- P3: mutex/latch por proceso; prueba SQL no aserta `membership.status` activo; `must_change_password` sin lector.

## Rediseño UX/UI de apps/web (2026-12-19, rama `feat/ui-redesign-2026-12-19`)

- P2: `capture/capture-workspace.tsx` sigue en ~1660 líneas (objetivo ≲900); la extracción de UX-41a/41a2 quedó parcial.
- P2: `capture/capture-origin-chooser.tsx` quedó sin uso (hay un selector de origen en línea en `capture-workspace.tsx`); eliminar o reutilizar.
- P2: verificación visual y E2E autenticadas pendientes: la sesión guardada de Playwright expiró (`pnpm e2e:auth` manual en `apps/web`). Specs a correr: `e2e/smoke.spec.ts`, `e2e/visual/*`, journeys 7, 17, 20 y 21, `dom-exhaustive`, proyecto mobile 390×844.
- P3: `menu/menu-catalog-editor.tsx`: clave/versión/tasa se movieron a «Avanzado» y se quitó el importe formateado bajo cada precio y `ACTIVE_HINT`; confirmar con el operador.
- P3: `navigation-trail.tsx` oculta la miga cuando solo tiene una entrada.
- P3: `menu-fields.test.ts` se ajustó a las nuevas clases del editor; revisar que siga cubriendo el contrato y no solo el estilo.

## CI de la PR 274 — fallos heredados de la rama base (2026-12-19)
- **PostgreSQL verification** («open capture snapshot details missing»): viene de `apps/api` y `supabase` de la rama `fix/smoke-2026-12-15-notes`, no de `apps/web`. Fuera del alcance del rediseño (nivel C no toca API/SQL); requieren tarea propia de nivel A/B.
- Journeys 2/3/4/5/23 fallaban desde el commit 6ba9f2d9 (tarjeta intermedia de captura); UX-61 actualiza el fixture `startDeliveryCapture`.
- **Compose smoke**: además del 404 en `/api/sync/devices`, `e2e/compose-smoke/run.mjs` esperaba el encabezado «Nueva captura» que la rama base ya había quitado; UX-62 lo alinea con `openCapture`. Si sigue en rojo, revisar el resto del paso de captura y el 404 de sync en la imagen del API.
- Journey 21 (repartidor) falló una vez en escritorio y pasó al reejecutar: posible flake del tablero del repartidor.
- Órdenes (UX-72, P3): el motivo de «Cobrar en caja» deshabilitado queda en `title` y `sr-only`, sin foco por teclado ni tooltip táctil; el select de Modalidad repite `label` y `aria-label`.

## Captura y entregas (2026-12-23)
- P2: la mesa elegida en Captura solo vive en sessionStorage; se pierde en otra pestaña o dispositivo.
- P2: idempotencia de `move_delivery` ante colisión concurrente entre órdenes distintas, sin probar.
- P3: reasignar repartidor desde Fallidas se oculta a partir de dos intentos.

## Configuración y consentimiento (2026-12-28)
- P2 aceptado: `authenticated` puede leer `app.restaurants.marketing_consent_enabled` por la Data API dentro de su restaurante (mismo caso que `branches.delivery_coverage_enabled`); no puede escribirlo ni expone datos de clientes.
- P3: `marketing_consent_setting_events` admite `occurred_at` posterior a `received_at` a propósito, para no fallar con relojes adelantados.
- P3: la guarda E2E `ensureBranchSelected` ya no comprueba «Sucursal activa», que desapareció con la barra superior.
- P3 (anterior a la ficha en columnas): con un solo teléfono, la etiqueta «Otro» vuelve a «Principal» (`changePhoneLabel` y `ensureOnePrimary` en `customer-editor.tsx`).

## Configurador de pizza en tres pasos (2026-12-28)
- P3: al editar una línea guardada cuya mitad usa una pizza ya inactiva, `ingredientGroupIds` (`capture/product-sheet.tsx`) no la considera y podría tratar sus ingredientes como adicionales de toda la pizza. Incluir los productos de `draft.a`/`draft.b`. Sin reproducir.
- P3 (previo): en `addFromSheet`, un conflicto al guardar puede mostrar el mensaje genérico de reintento porque `error` es el del render anterior.

## Correcciones de CI del PR 275 (2026-12-28) — P3

- `apps/local-host/src/migrate.ts` (`stageMigrationSql`): la expresión del `COMMIT` final no distingue comentarios. Una migración futura que termine en `-- … commit;` se prepararía mal. Ninguna de las 119 actuales lo hace.
- `supabase/tests/pizza_model_v2_invariants.sql`: el vector sin cargos ya no distingue `charges: []` de `charges: null` o ausente. Se cierra con una aserción de `jsonb_typeof(vector->'charges') = 'array'`.
- `supabase/tests/order_deliveries_invariants.sql`: elige el flujo según si `courier_user_id` admite nulos. Si una migración futura volviera a exigir repartidor, la prueba usaría el flujo antiguo en vez de fallar.
- `e2e/compose-smoke/run.mjs`: el cierre acepta «Recibo no disponible» como cobro válido (ya era así).
- `infra/docker/Caddyfile`: todo `/api/*` va al API, también las rutas de la web `/api/sync/*` y `/api/reports/*`. Leído en el código, sin probar con Caddy real. Propuesto como tarea aparte.
- P3: `lineHalvesView` compara las mitades por nombre porque el detalle de orden no trae `flavorOptionId`; dos pizzas distintas con el mismo nombre e ingredientes iguales se verían como una entera.
- `journey-7`: sin repartidores ya no se comprueba que la pantalla explique el motivo, y se salta si el tablero de entregas no carga (se vería verde). «Entrega movida.» es un aviso genérico; el estado se confirma por API sólo en el 7.
- `goToCaptureStep` (`journey-test.ts`) detecta las capturas de dos pasos buscando «de 2» en el texto.
- `seed-journeys.mjs` sólo siembra un producto legado: el configurador de pizza de tres pasos no tiene E2E.
- Sin comprobar: si la base tarda más de 5 s, la API responde 403 de permisos en vez de un error de disponibilidad.
- Leído en el código: el detalle de la orden no pasa `catalogGroups` a `ProductSheet`, así que una pizza V2 abriría ahí la hoja genérica.
