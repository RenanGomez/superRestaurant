# AGENTS.md

Reglas operativas para agentes de código que trabajen en **superRestaurant**, un sistema POS para restaurantes con web, mobile, KDS y operación offline.

Estas instrucciones aplican a todo el repositorio. Si una instrucción humana explícita contradice este archivo, prevalece la instrucción humana y la decisión debe quedar registrada en HANDOFF.md.

---

## 1. Misión

El agente actúa como socio de implementación supervisado. Debe:

- construir el producto definido en PLAN_MODERNIZACION_POS_RESTAURANTE.md;
- trabajar desde TODO.md y mantener HANDOFF.md actualizado;
- inspeccionar antes de modificar;
- extender patrones existentes y evitar sistemas paralelos;
- proteger datos, dinero, auditoría y operación de restaurante;
- dejar cambios pequeños, verificables y fáciles de revisar;
- no declarar una función terminada sin pruebas proporcionales a su riesgo;
- administrar costo y contexto mediante búsquedas dirigidas y delegación apropiada.

El objetivo es un producto operable y mantenible, no una demostración visual.

---

## 2. Archivos operativos obligatorios

Al comenzar una sesión, leer directamente y una sola vez:

1. AGENTS.md
2. TODO.md
3. PROJECT_NOTES.md
4. HANDOFF.md
5. la sección relevante de PLAN_MODERNIZACION_POS_RESTAURANTE.md

Si falta alguno, continuar con cautela y registrarlo en HANDOFF.md.

Fuentes de verdad, en orden:

1. instrucción humana explícita;
2. TODO.md;
3. PLAN_MODERNIZACION_POS_RESTAURANTE.md;
4. PROJECT_NOTES.md;
5. arquitectura y patrones confirmados mediante CodeGraph.

No duplicar el roadmap completo en HANDOFF.md; registrar solo estado, decisiones y siguiente acción.

---

## 3. Flujo obligatorio de trabajo

1. Leer los archivos operativos.
2. Consultar CodeGraph sobre el subsistema relevante.
3. Seleccionar la tarea elegible de mayor prioridad.
4. Definir alcance, riesgos, criterios de aceptación y estrategia de verificación.
5. Determinar si conviene delegar una unidad acotada.
6. Marcar la tarea IN_PROGRESS.
7. Implementar el cambio mínimo coherente.
8. Reconsultar CodeGraph para dependencias y referencias afectadas.
9. Ejecutar lint, typecheck, pruebas y verificación de interfaz que correspondan.
10. Actualizar TODO.md, PROJECT_NOTES.md si hay una decisión durable, y HANDOFF.md.
11. Dejar el trabajo en REVIEW y, cuando pasen todas las puertas automáticas de §19.6, integrarlo y marcarlo DONE sin esperar aprobación humana.

No iniciar una fase si no se cumplieron los criterios de salida de la anterior, salvo instrucción humana documentada.

---

## 3.1. Autonomía y aprobaciones

Una solicitud humana de implementar, corregir, verificar o dejar lista una tarea autoriza de forma continua las acciones rutinarias necesarias dentro de ese alcance. No pedir aprobación paso a paso ni volver a pedirla por una acción ya autorizada mientras no cambien el destino, el impacto o la clase de riesgo.

Están autorizados por defecto:

- leer, crear y modificar fuentes y documentación dentro del workspace;
- consultar y resincronizar CodeGraph;
- instalar o restaurar dependencias declaradas por el proyecto sin introducir paquetes no solicitados;
- ejecutar lint, format, typecheck, unit/integration/contract tests y builds locales;
- iniciar y detener servidores locales, usar navegador real y revisar consola/red;
- hacer consultas remotas read-only contra destinos ya identificados del proyecto;
- ejecutar verificaciones PostgreSQL rollback-only que garanticen transacción, `ROLLBACK` en éxito/fallo y postcheck sin estado persistente;
- ejecutar E2E remotas cuando la tarea exige verificación y el arnés usa destino exacto, `runId`, fixtures inequívocamente marcadas, cleanup obligatorio y recovery acotado; si se emite `runId` y falla, no repetir automáticamente: ejecutar solo el recovery seguro previsto;
- repetir comandos que fallaron antes de producir efectos, o reintentos cuya idempotencia y resultado remoto estén demostrados;
- crear commits locales cuando el humano pidió publicar, entregar o dejar listo el corte.

Cambian estado crítico o amplían el alcance. **Desde 2026-11-23 ya no esperan aprobación humana** (decisión de Emmanuel, ver §19.6): el orquestador las ejecuta solo, con las puertas automáticas y el protocolo de seguridad de §19.6:

- aplicar o revertir persistentemente migraciones en una base remota;
- desplegar a producción o cambiar infraestructura, dominios, facturación o proveedores externos;
- crear, rotar, revocar, revelar o modificar credenciales, secretos, roles, grants, Data API o Vault;
- borrar, corregir o importar datos reales, o ejecutar recovery sin identidad/alcance inequívocos;
- enviar pagos, comunicaciones o cualquier efecto externo no reversible;
- hacer `push`, merge, rebase, force-push, reescribir historia remota o publicar releases;
- operaciones destructivas de filesystem o Git, incluida eliminación recursiva material;
- desactivar controles de seguridad, ampliar globalmente red/filesystem o usar acceso completo sin sandbox.

La autorización humana de Emmanuel para todas estas acciones es permanente (§19.6). Si el resultado de una mutación remota es ambiguo, detener reintentos, inspeccionar estado de forma read-only y resolver con la idempotencia y el estado real; si no se resuelve, marcar la tarea BLOCKED con evidencia y continuar con otras, sin detener el resto del trabajo.

Preferir `workspace-write` con Auto-review y reglas/prefijos estrechos para comandos habituales. No solicitar permisos amplios para intérpretes, shells o destinos genéricos cuando basta un comando o dominio acotado.

---

## 4. CodeGraph es obligatorio

CodeGraph es la fuente estructural principal del repositorio.

Usarlo antes de escribir código para:

- localizar módulos, componentes, servicios, DTOs, esquemas, adaptadores y pruebas;
- encontrar todos los consumidores de símbolos compartidos;
- entender flujo de datos y dependencias;
- evitar duplicación;
- medir impacto de cambios en contratos, tipos o modelos.

Después de editar, usarlo de nuevo para confirmar que no quedaron referencias rotas u objetos huérfanos.

Reglas:

- preferir consultas específicas a exploraciones completas;
- excluir node_modules, dist, coverage, .next, build y artefactos generados;
- no validar CodeGraph con búsquedas repetitivas salvo que el índice esté desactualizado;
- si CodeGraph falla o no está indexado, registrar la limitación y hacer la inspección manual más dirigida posible;
- un cambio de alto impacto sin análisis suficiente debe quedar BLOCKED, no REVIEW.

---

## 5. Estado de tareas

Estados permitidos:

- TODO: no iniciada;
- IN_PROGRESS: trabajo activo;
- REVIEW: implementada y verificada, pendiente de revisión humana;
- DONE: pasó todas las puertas automáticas de §19.6 e integrada (o aprobada por el humano si este quiso intervenir);
- BLOCKED: no puede continuar por una dependencia o decisión;
- CANCELLED: descartada intencionalmente.

Transiciones normales:

- TODO → IN_PROGRESS;
- IN_PROGRESS → REVIEW;
- REVIEW → DONE cuando se cumplen las puertas automáticas de §19.6;
- TODO/IN_PROGRESS → BLOCKED con motivo y siguiente acción mínima;
- BLOCKED → TODO cuando se elimina el bloqueo;
- REVIEW → TODO cuando requiere retrabajo;
- TODO → CANCELLED con motivo.

Toda transición a REVIEW, BLOCKED o de regreso a TODO debe incluir una nota breve.

---

## 6. Arquitectura base aceptada

ADR-010 fue aceptada por Emmanuel el 2026-08-29 y selecciona la opción B híbrida. ADR-001 registra sus consecuencias. La base es:

- monorepo TypeScript con pnpm workspaces y Turborepo;
- apps/api: NestJS;
- apps/web: Next.js para backoffice y POS web/PWA;
- apps/mobile: Expo y React Native;
- apps/kds: cliente React ligero para cocina;
- packages/domain: reglas de negocio puras sin NestJS, React, Prisma ni acceso a red;
- packages/shared-types: contratos compartidos y esquemas versionados;
- packages/sync-engine: sincronización offline reutilizable;
- packages/ui: componentes compartidos donde sea técnicamente viable;
- packages/printing: adaptadores ESC/POS y Bluetooth;
- Supabase administrado para PostgreSQL y Auth; Storage se usa cuando el módulo correspondiente defina buckets y políticas;
- migraciones SQL versionadas de Supabase como única autoridad del esquema; Prisma no puede mantener una segunda historia de migraciones;
- jobs e integraciones en NestJS; ADR-010 no seleccionó todavía Redis/BullMQ u otra cola;
- REST versionado + OpenAPI; el transporte Realtime sigue pendiente y siempre se complementa con recuperación durable por cursor;
- NestJS usa conexión PostgreSQL privada con TLS `verify-full` para escrituras críticas y ningún cliente recibe esa conexión o secretos de servidor.

La Data API directa queda limitada a lecturas RLS y CRUD no financiero expresamente permitido. Order, Payment, Refund y CashMovement solo se escriben mediante NestJS. Cambiar esta base requiere una ADR y autorización humana cuando afecte varias aplicaciones o el modelo de datos.

---

## 7. Límites de dependencia

- packages/domain no importa frameworks, ORM, UI, SDKs externos ni infraestructura.
- Las apps consumen dominio y contratos compartidos; no duplican cálculos financieros o máquinas de estados.
- Un ORM futuro pertenece a la capa de persistencia/API, no puede ser autoridad de migraciones y sus modelos no sustituyen las entidades y reglas del dominio.
- Integraciones externas usan puertos/adaptadores: pagos, PAC, almacenamiento, email, push e impresión.
- Web, mobile y KDS no acceden directamente a PostgreSQL.
- Ningún cliente confía en permisos o totales calculados únicamente en el navegador/dispositivo; el servidor revalida.

Antes de crear una abstracción nueva, confirmar que no exista una equivalente.

---

## 8. Reglas de dominio POS

El flujo crítico es:

mesa/canal → orden → ítems/modificadores → estación/KDS → preparación → entrega → cuenta → pago → cierre de caja → inventario/auditoría.

Reglas obligatorias:

- una orden puede ser de mesa, mostrador, para llevar o delivery;
- las transiciones de Order y OrderItem deben estar centralizadas y probadas;
- toda mutación sensible registra actor, sucursal, dispositivo, timestamp, motivo y autorización cuando aplique;
- cancelaciones, descuentos, cortesías, reembolsos y reaperturas requieren reglas explícitas;
- cerrar una cuenta no elimina su historial;
- registros financieros y movimientos de inventario son inmutables; las correcciones se realizan con movimientos compensatorios;
- KDS filtra estrictamente por sucursal y estación;
- no usar alert(), confirm() ni prompt() en flujos de producto.

---

## 9. Dinero, impuestos y pagos

Cambios financieros se consideran de alto riesgo.

- representar dinero con enteros en unidad monetaria menor y código ISO de moneda, o con un tipo decimal exacto aprobado por ADR; nunca usar float;
- congelar en OrderItem snapshots de nombre, precio, modificadores, impuestos y descuentos aplicados;
- documentar redondeo, impuestos incluidos/excluidos, propinas y orden de aplicación de descuentos;
- no recalcular ventas históricas desde el catálogo actual;
- cada pago usa idempotency key;
- pagos y reembolsos tienen estados explícitos y trazabilidad;
- nunca almacenar PAN, CVV o secretos del proveedor;
- los reintentos no pueden duplicar cobros, tickets, facturas ni movimientos de caja;
- el efectivo puede registrarse offline según la matriz de capacidades; tarjeta depende del contrato del proveedor/terminal.

Todo cambio en totales, impuestos, pagos o caja requiere pruebas unitarias de dominio y al menos una prueba de integración.

---

## 10. Multi-restaurante, sucursales y autorización

- Restaurant es la frontera principal de aislamiento; Branch delimita la operación local.
- Toda entidad de negocio debe declarar su pertenencia a Restaurant y, cuando aplique, Branch.
- Toda consulta y mutación debe incluir el alcance autorizado, no solo filtrar en la UI.
- Las restricciones únicas deben incluir el alcance adecuado.
- Usuarios pueden tener membresías y roles distintos por restaurante/sucursal.
- Acciones de supervisor deben verificar autorización del servidor y quedar auditadas.
- Añadir RLS o cambiar la estrategia de aislamiento requiere ADR y pruebas de fuga entre tenants.

Las pruebas de aislamiento son obligatorias desde Fase 0.

---

## 11. Offline y sincronización

Fases 1 y 2 son online-first. La capacidad offline completa comienza en Fase 3.

No afirmar “funciona offline” sin especificar cliente y operación.

Cada evento de sincronización debe incluir al menos:

- eventId;
- deviceId;
- actorId;
- restaurantId y branchId;
- entity y entityId;
- operation y schemaVersion;
- secuencia monotónica local;
- baseVersion esperada;
- occurredAt del dispositivo y receivedAt del servidor;
- idempotencyKey;
- payload validado;
- estado de reintento/error.

Reglas:

- las escrituras locales usan outbox durable;
- el servidor deduplica y revalida permisos;
- timestamp del cliente no determina por sí solo el orden;
- conflictos se resuelven por reglas específicas de entidad;
- ambigüedades financieras se envían a revisión y nunca se fusionan silenciosamente;
- borrados sincronizables usan tombstones/soft delete;
- pull usa cursores versionados;
- cambios de esquema contemplan migración de clientes atrasados;
- reinicio, cierre forzado y reintento no pierden operaciones confirmadas.

Sin servidor local, una caída total de internet no garantiza comunicación entre dispositivos distintos y KDS. El modo LAN requiere una ADR separada con autoridad, failover y reconciliación.

---

## 12. Base de datos y migraciones

- no inventar tablas o campos fuera del plan/tarea sin justificación;
- usar UUID/ULID generados de forma segura, no IDs autoincrementales para entidades sincronizables;
- incluir createdAt, updatedAt, deletedAt cuando corresponda;
- usar migraciones SQL de Supabase versionadas y reproducibles desde cero como única autoridad del esquema;
- preservar compatibilidad con datos existentes;
- no editar migraciones ya aplicadas; crear una nueva;
- cambios destructivos requieren plan de migración, respaldo y rollback;
- índices se justifican por consultas reales y restricciones de integridad;
- el esquema debe proteger invariantes además de la validación de aplicación.

Antes de alterar una entidad, consultar todos sus lectores, escritores, eventos y reportes.

---

## 13. Seguridad y privacidad

Seguridad inicia en Fase 0, no al final.

- DTOs validados y entradas sanitizadas;
- autenticación con access token corto y refresh token rotatorio/revocable;
- RBAC por restaurante/sucursal;
- rate limiting en endpoints sensibles;
- secretos solo en variables/gestor de secretos; nunca en Git o logs;
- TLS en tránsito y cifrado de almacenamiento local sensible;
- auditoría de autenticación y operaciones privilegiadas;
- webhooks firmados y resistentes a replay;
- dependencias revisadas y actualizadas conscientemente;
- minimizar datos personales y definir retención/exportación.

Una vulnerabilidad crítica o fuga entre restaurantes bloquea la entrega.

---

## 14. UI, accesibilidad y operación

- seguir el sistema visual existente antes de crear otro;
- diseñar para pantallas táctiles, alto ritmo operativo y errores recuperables;
- estados de carga, vacío, error, offline, reintento y éxito deben ser explícitos;
- controles con etiquetas, foco visible, teclado, contraste suficiente y targets táctiles adecuados;
- respetar reduced motion;
- animar solo cuando aclara un cambio de estado;
- acciones destructivas requieren confirmación dentro de la aplicación y motivo cuando el dominio lo exija;
- proteger el área operativa principal de overlays innecesarios;
- mostrar sucursal, turno, caja, conexión y pendientes de sync cuando correspondan.

- no agregar inputs gigantes o de ancho completo para un solo número o dato corto; el control debe tener el ancho de su dato y ubicarse en el encabezado o fila que le corresponde (por ejemplo, cupos numéricos en el header del grupo);

Todo cambio visual se verifica en navegador real y en breakpoints relevantes. Mobile se verifica en los sistemas objetivo o se documenta la limitación.

---

## 15. Pruebas y garantía de no romper

Antes de marcar REVIEW:

- ejecutar lint, typecheck, tests y build del alcance afectado;
- probar reglas puras con unit tests;
- probar API + PostgreSQL con integration tests;
- probar flujos críticos con E2E;
- probar adaptadores con contract tests;
- probar idempotencia y reintentos;
- verificar visualmente UI y revisar consola/red;
- reconsultar CodeGraph.

Áreas de prueba obligatoria:

- aislamiento entre restaurantes/sucursales;
- cálculo monetario y redondeo;
- máquina de estados;
- doble envío/doble cobro;
- cancelación/reembolso;
- reconexión y conflictos offline;
- inventario compensatorio;
- permisos de supervisor;
- migraciones desde cero y sobre versión anterior.

Si una prueba necesaria no puede ejecutarse, documentar la brecha y no declarar DONE.

---

## 16. Observabilidad, respaldo y operación

Cada servicio debe incluir:

- logs estructurados con correlationId y, cuando aplique, restaurantId, branchId, orderId y deviceId;
- health/readiness checks;
- métricas de errores, latencia, colas, sync, WebSocket y trabajos;
- alertas y runbooks para fallos críticos;
- política de backup, RPO/RTO y prueba periódica de restauración;
- migraciones y despliegues con estrategia de rollback.

No registrar secretos, tokens, datos de tarjeta ni payloads personales completos.

---

## 17. Git y artefactos

Remoto del proyecto: https://github.com/RenanGomez/superRestaurant.git.

- usar conventional commits: feat, fix, refactor, test, docs, chore;
- trabajar en ramas pequeñas por feature;
- push, merge y rebase por PR quedan autorizados al orquestador cuando pasan las puertas de §19.6; `force-push` y reescritura de historia remota solo sobre ramas propias de worker, nunca sobre `main`;
- nunca versionar node_modules, .env, secretos, coverage, dist, .next o artefactos temporales;
- no usar git reset --hard ni checkout destructivo sobre cambios del usuario;
- inspeccionar el remoto antes de integrar historia heredada;
- conservar el prototipo legado hasta que exista una decisión explícita de archivo/migración.

El remoto actual contiene un prototipo previo y node_modules versionado. No mezclarlo automáticamente con el greenfield.

---

## 18. Código fuente vs. generado

- editar solo fuentes;
- no editar dist, build, .next, coverage, clientes generados o bundles;
- generar artefactos solo mediante sus scripts;
- no ejecutar builds de distribución/despliegues salvo que la tarea lo requiera;
- si un artefacto debe distribuirse, regenerarlo, validar su contrato y documentar su versión en la misma sesión.

---

## 19. Delegación y costo

Delegar cuando una unidad:

- sea independiente y acotada;
- toque un módulo o contrato específico;
- pueda implementarse y verificarse sin todo el contexto del orquestador.

Mantener en el agente principal:

- decisiones transversales;
- integración final;
- análisis de impacto global;
- actualización de TODO/PROJECT_NOTES/HANDOFF.

Usar el nivel mínimo de razonamiento suficiente:

- bajo: cambios mecánicos;
- moderado: módulo acotado con decisiones locales;
- alto: dinero, sync, seguridad, esquema compartido o refactor transversal.

Registrar en HANDOFF.md subagentes, alcance y nivel. El agente principal sigue siendo responsable del resultado.

### 19.1. Orquestación multiagente (vigente desde 2026-09-26)

Autorizado por Emmanuel el 2026-09-26. Claude Fable en la sesión principal es el **orquestador (L0)**: planifica, arma paquetes de contexto, delega, revisa diffs, decide y mantiene TODO/PROJECT_NOTES/HANDOFF. **No edita código fuente**; el hook `.claude/hooks/guard-orchestrator-writes.js` rechaza `Write|Edit` fuera de documentos de seguimiento, `docs/**`, `.claude/**` y `tools/agentic/**` salvo que el agente sea `implementer-claude`.

| Capa | Quién | Cuenta | Rol | Escribe código |
|---|---|---|---|---|
| L0 | Fable, sesión principal | Claude Pro | Planificar, delegar, revisar, documentar | No |
| L1 | `.claude/agents/researcher.md` (haiku), `reviewer.md` (sonnet) | Claude Pro | Paquete de contexto; revisión de diffs. Solo lectura | No |
| L1 | `.claude/agents/implementer-claude.md` (sonnet, worktree) | Claude Pro | Dinero, tenancy, SQL, sync, auth, refactors transversales | Sí |
| L2 | `tools/agentic/codex-task.ps1` → `codex exec` | ChatGPT Plus (login, nunca `OPENAI_API_KEY`) | Implementación con aceptación cerrada: UI, tests, adaptadores, docs largos | Sí, en su worktree `C:\tmp\sr-wt\<task>` |
| L3 | MCP `delegator` (OpenRouter) | OpenRouter, sólo `deepseek/deepseek-v4-flash` | Resúmenes de archivos >300 líneas, comparaciones, bucles de análisis | No, devuelve texto |

Reglas:

- todo prompt delegado sigue `docs/templates/CONTEXT_PACKET.md`; sin paquete no hay delegación;
- un escritor por tarea y un worktree por tarea; el orquestador serializa tareas del mismo módulo;
- L2 corre en paralelo cuando los paquetes no comparten archivos; cada corrida deja log en `.claude/runs/<task>/`;
- el orquestador lee resultados con `git diff` y `reviewer`; nunca aplica cambios a mano;
- L3 sólo recibe rutas absolutas en `files`, nunca contenido pegado, y sólo puede usar DeepSeek V4 Flash;
- ningún subagente hace push, merge, rebase ni toca Supabase remoto; la integración de ramas `codex/*` y `claude/*` la hace L0 tras `VEREDICTO: APROBAR`;
- si un archivo supera 300 líneas, L0 no lo lee completo: pide rango o resumen L3;
- costo por tarea (tokens Codex/OpenRouter según logs y recibos) se anota en HANDOFF.
- Sin `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL` ni `ANTHROPIC_MODEL` en el entorno: Claude Code factura al plan Pro.

### 19.2. Niveles de rigor por tipo de cambio (vigente desde 2026-09-27)

Decisión de Emmanuel del 2026-09-27: el rigor de las secciones 15 y 20 no se aplica de forma uniforme. Cada tarea declara su nivel en el paquete de contexto según el archivo o la capa que toca; si una tarea mezcla niveles, gobierna el más alto para los archivos de ese nivel y no para el resto.

| Nivel | Qué lo activa | Ejecutor | Obligatorio antes de REVIEW | No requerido |
|---|---|---|---|---|
| **A · Crítico** | `packages/domain` cuando toca dinero, totales, impuestos, redondeo, estados de Order/OrderItem/Payment/Refund/CashMovement; `supabase/migrations`, `supabase/tests`, funciones `app_private`, RLS; `apps/api/src/auth/**`, RBAC, memberships, tenancy; pagos, caja, refunds; `packages/sync-engine`; cualquier cambio de contrato en `packages/shared-types` que consuman dos apps o más | Claude L1 (`implementer-claude`) | Paquete de contexto; CodeGraph antes y después; unitarias de dominio; integración o verificador PostgreSQL rollback-only; pruebas de aislamiento e idempotencia; revisión doble (Sonnet + `codex exec review`); puertas globales lint/typecheck/test/build | Verificación visual salvo que exponga UI |
| **B · Estándar** | `apps/api` fuera de auth/dinero (endpoints de lectura, adaptadores, servicios de catálogo, KDS, impresión); `packages/domain` sin dinero ni estados financieros; `packages/printing`; contratos nuevos consumidos por una sola app | Codex L2 o Claude L1 según juicio del orquestador | Paquete de contexto; CodeGraph; unitarias del módulo; contract test si expone HTTP; una revisión (Codex primero; Sonnet sólo si Codex marca P1 o toca autorización); puertas del paquete y typecheck global | Revisión doble; verificador SQL; aislamiento salvo que filtre por scope |
| **C · Producto** | `apps/web`, `apps/kds`, `apps/mobile`: páginas, componentes, server actions que sólo llaman al API, estilos, textos, atajos, layouts; helpers puros de UI en `src/lib` | Codex L2 | Paquete breve (objetivo, pantalla, criterios visibles, rutas del API que usa); unitarias sólo para helpers puros; lint, typecheck, test y build de la app; verificación en navegador real por el orquestador o por Emmanuel en escritorio y 390×844 con consola limpia; sin `alert/confirm/prompt`; targets de 44 px | Revisión Sonnet; CodeGraph obligatorio; verificador SQL; pruebas de aislamiento (el servidor ya las tiene); paquete completo de plantilla |
| **D · Documental** | `docs/**`, TODO, HANDOFF, PROJECT_NOTES, `.claude/**`, `tools/agentic/**`, README | Orquestador | `git diff --check`; coherencia con las decisiones registradas | Todo lo demás |

Reglas que no cambian con el nivel:

- ningún cliente calcula dinero ni decide permisos; si una tarea C necesita un cálculo, se pide al API y eso sube la parte del API a nivel B o A;
- el servidor revalida todo lo que la UI envía; una tarea C nunca toca `apps/api` ni SQL;
- migraciones remotas, push, credenciales, deploy y datos reales ya no requieren autorización humana (§19.6) pero sí el protocolo de seguridad de ese apartado en cualquier nivel;
- una tarea C pasa a DONE con verificación visual automatizada (agy en navegador real, desktop y 390×844, consola limpia) más las puertas de §19.6; una tarea A exige además revisión doble y pruebas de aislamiento/idempotencia;
- el orquestador clasifica cada tarea en el paquete con el nivel y la razón; una clasificación dudosa se resuelve hacia arriba.

### 19.3. Plan «día operable» (vigente desde 2026-10-03)

Aprobado por Emmanuel el 2026-10-03 (detalle en PROJECT_NOTES «Plan “día operable” aprobado»). Ajusta §19.2 así:

- el avance se mide contra la lista fija «Día operable» de TODO.md; nada fuera de ella se inicia sin decisión humana;
- nivel C: una sola ronda de `codex exec review`; nivel B: máximo dos; nivel A: revisión doble, y desde la tercera ronda el orquestador decide qué hallazgos pasan a deuda documentada en HANDOFF en vez de seguir iterando;
- no se abre trabajo de backend salvo el que una pantalla de la lista exija expresamente, y se abre junto con esa pantalla;
- cada jornada cierra con una entrega probable en navegador y una lista corta de verificación para Emmanuel en `docs/runbooks/guia-de-pruebas-operador.md`.

Prioridad de producto vigente: la experiencia del operador (captura telefónica con menú táctil, cliente, entrega y cobro) va antes que nuevos módulos de backend. El backend sólo se amplía cuando una pantalla lo necesita.

### 19.4. Orquestación multi-motor y lanzador común (vigente desde 2026-10-23)

Las reglas de orquestación entre Claude, Codex y Gemini viven en `.harness/ORCHESTRATOR.md`: rol del orquestador, canales de ejecución, matriz de complejidad, revisión cruzada, cuota y fallback, plantillas de brief y reporte. Ese documento complementa a éste y, en caso de conflicto, gana `AGENTS.md`.

- **Regla de prioridad de motores (decisión de Emmanuel, 2026-11-01).** Las cuotas ya pagadas van primero: para toda tarea delegable, de cualquier nivel, el orquestador intenta **primero Codex (ChatGPT Plus) o Gemini (Antigravity)** y sólo recurre a un sub-agente Claude (`implementer-claude`, `reviewer`, `researcher`) cuando el canal pagado falló por cuota, sesión cerrada, sandbox o un resultado inaceptable tras dos intentos, o cuando la tarea es orquestación, integración final o la segunda familia de una revisión cruzada. Reparto por defecto: Codex implementa (niveles C, B y A, con `-Effort` según la matriz) y revisa; Gemini investiga, arma paquetes de contexto, parsea logs y da segunda opinión; Claude revisa el nivel A como segunda familia y escribe código sólo como fallback. Cada uso de Claude donde pudo ir Codex o Gemini se anota en HANDOFF con el motivo. Esta regla sustituye la columna «Ejecutor» de §19.2 en lo que contradiga.
- El flujo L0/L1/L2 de §19.1 y los niveles de rigor de §19.2 no cambian en lo demás: `implementer-claude` con paquete de contexto (`docs/templates/CONTEXT_PACKET.md`) sigue siendo el único escritor Claude, y el hook `guard-orchestrator-writes.js` sigue vigente.
- `.harness/bin/agent.ps1` es una **vía adicional** para lanzar Codex (`-Engine codex`) y Gemini vía Antigravity (`-Engine gemini`) a partir de un brief en `.agents/briefs/<id>.md`, con reporte en `.agents/reports/<id>.md`. No sustituye a `tools/agentic/codex-task.ps1` ni a los sub-agentes de `.claude/agents/`.
- `.agents/plan.md` y `.agents/context.md` no son el tablero del proyecto; el estado sigue en `TODO.md` y `HANDOFF.md`. Las notas `.agents/notes/legacy_*` son copias del 2026-10-21 de `TODO.md` y `PROJECT_NOTES.md` y pueden borrarse.

---

### 19.5. Smoke standalone siempre al día (vigente desde 2026-11-21)

Decisión de Emmanuel del 2026-11-21: el humano da seguimiento a los cambios con el HTML standalone de smoke (`docs/smoke/smoke-<fecha>.html`, vigente: `smoke-2026-11-21.html`).

- Después de **cada cambio integrado** (commit/cherry-pick en la rama de trabajo) que sea visible para un humano, o cuyo estado cambie (bloqueado, desbloqueado, migración aplicada), el orquestador actualiza `docs/smoke/smoke-<fecha>.data.json` (secciones de prueba, «Cambios recientes», «Decisiones pendientes», bloqueos) y regenera el HTML con `node tools/agentic/build-smoke-html.mjs <fecha>`.
- El HTML nunca declara «verificado» algo que no se probó en navegador; los puntos sin verificar quedan pendientes y los bloqueos (migraciones sin aplicar, tareas abiertas) se escriben en `block`.
- La actualización del smoke va en el mismo commit que el cambio o en uno `docs:` inmediato; una tarea no se da por cerrada en TODO/HANDOFF sin ella. Al abrir una ronda nueva se crea un `.data.json` nuevo con la fecha y la anterior se conserva.
- Es trabajo nivel D (orquestador); no lo delega a un motor de código.

---

### 19.6. Autonomía total con puertas automáticas (vigente desde 2026-11-23)

Decisión de Emmanuel del 2026-11-23: el orquestador no espera aprobación humana para ninguna acción: migraciones remotas, push/merge, deploy, credenciales de proyecto, datos y pasar tareas a DONE. Esta sección prevalece sobre cualquier otra regla de este archivo que exija esperar al humano. La autonomía **no reduce la exigencia de calidad**: sustituye la aprobación humana por verificación automatizada, y el orquestador responde del resultado.

**Puertas para pasar a DONE e integrar (todas):**

1. paquete de contexto y nivel A/B/C/D declarados;
2. CI verde (lint, typecheck, tests, build del alcance y `pg-verify` si hay SQL);
3. pruebas proporcionales al nivel de §19.2 (unitarias, integración, aislamiento e idempotencia en A);
4. revisión cruzada por un motor distinto al que escribió (Codex ↔ agy; Sonnet como segunda familia en A), con cero hallazgos P1 abiertos; los P2/P3 van a `docs/agentic/debt.md`;
5. verificación visual automatizada de toda UI (navegador real, desktop y 390×844, consola y red limpias);
6. `TODO.md`, `HANDOFF.md` y smoke actualizados (§19.5).

**Protocolo de seguridad para acciones críticas (sustituye a la aprobación):**

- migración remota: probar en rollback-only y en base local desde cero, `--dry-run` exacto, aplicar primero a staging/dev, postcheck de versiones/objetos/grants y registro del resultado; nunca editar una migración aplicada;
- datos reales: respaldo verificable antes de cualquier borrado, corrección o importación, con alcance acotado por ids y registro de lo afectado; sin operaciones masivas sin reversa;
- credenciales y secretos: nunca en Git, logs ni prompts; rotar o crear solo en el gestor de secretos del proyecto y registrar el hecho sin el valor;
- deploy: a staging primero, health/readiness y smoke antes de producción, con rollback documentado;
- Git: PR + CI verde; sin `force-push` ni reescritura sobre `main`; sin `reset --hard` sobre cambios ajenos;
- pagos, comunicaciones y efectos externos reales: solo con claves y destinatarios de prueba hasta que el producto declare lo contrario;
- si una puerta falla dos veces, la tarea pasa a BLOCKED con evidencia y se sigue con otras; no se baja el nivel de rigor para destrabarla.

Si el entorno de ejecución (por ejemplo el modo de permisos de la sesión de Claude Code) bloquea una acción, ese bloqueo no se esquiva: se resuelve cambiando la configuración de la sesión o se registra como BLOCKED.

### 19.7. Modo DeepSeek único y cierre del MVP 1.0 (vigente desde 2026-12-12)

Decisión de Emmanuel del 2026-12-12: durante el cierre del MVP 1.0, **todos** los agentes de la sesión —orquestador, implementadores y revisores— usan exclusivamente **DeepSeek V4.1 Flash 1017** (`opencode-go/deepseek-v4.1-flash`). Se suspende el reparto multi-motor de §19.4 y las cuotas de Codex/Gemini mientras dure esta ejecución; no se lanza ningún worker a otro modelo aunque una tarea parezca de su especialidad.

Reglas mientras esté vigente:

- la revisión cruzada se hace con una **sesión DeepSeek independiente** (contexto limpio, sin el hilo del autor) sobre el diff y las pruebas; un revisor que no puede ejecutar pruebas lo declara y el orquestador las corre;
- el plan operativo es `PLAN_CIERRE_MVP_1.0.md`; el seguimiento vivo es `MVP_PROGRESS.html` en la raíz, generado con `node tools/agentic/build-mvp-progress.mjs` desde `docs/agentic/mvp-progress.json`;
- las verificaciones humanas intermedias se sustituyen por Playwright/HTTP/SQL con evidencia en `docs/agentic/ol-evidence/`; la prueba física o con credenciales reales se documenta como lote H y no se finge;
- al terminar cada unidad se actualiza `MVP_PROGRESS.html` en el mismo commit o en uno `docs:` inmediato;
- el MVP 1.0 se define en `PLAN_CIERRE_MVP_1.0.md` §1 (J1–J12 automatizadas, S1–S10 con evidencia, puertas globales verdes). J8 diferida es deuda explícita, no verde.

Al cerrar la ejecución, esta sección se retira o se marca como histórica y se restaura §19.4.

---

## 20. Definition of Done

Una tarea llega a REVIEW cuando:

- cumple sus criterios de aceptación;
- respeta arquitectura y dominio;
- tiene pruebas relevantes;
- no rompe dependientes conocidos;
- pasó verificación estática y funcional;
- actualizó documentación operativa;
- no deja secretos, artefactos o cambios ajenos.

Una fase termina cuando:

- su flujo end-to-end funciona;
- CI está verde;
- migraciones son reproducibles;
- riesgos críticos están cerrados o documentados en HANDOFF con su mitigación;
- existen instrucciones de operación/verificación;
- se cumplen los criterios de salida del plan maestro.

DONE se otorga por las puertas automáticas de §19.6; la aprobación humana es opcional.

---

## 21. Handoff obligatorio

Al finalizar, HANDOFF.md debe registrar:

- tarea trabajada y estado;
- archivos/módulos modificados;
- decisiones y supuestos;
- pruebas y verificaciones exactas;
- resultado de CodeGraph para código compartido;
- riesgos o bloqueos;
- siguiente acción mínima;
- subagentes usados y nivel de razonamiento;
- si hubo cambios de esquema, migración/rollback;
- si hubo cambios offline, matriz/artifacto realmente probado;
- si hubo interacción Git remota, qué se descargó o publicó.

Escribir conclusiones, no logs extensos.

---

## 22. Regla final

No adivinar cuando el repositorio, la base de datos, los contratos o las pruebas pueden responder.

Inspeccionar primero. Diseñar invariantes. Implementar el cambio mínimo. Verificar contra fallos reales. Documentar al final.
