# Manual del orquestador Sonnet para el plan «Operable local»

Este documento es la única guía operativa que necesita la sesión Sonnet. Se lee completo al empezar cada sesión y se sigue sin pedir autorización a Emmanuel: la autorización es permanente (AGENTS §3.1 y §19.6) y la da este plan. Emmanuel lo pidió el 2026-12-01 «sin estar pausándose y esperando autorizaciones mías», con los tres motores trabajando en paralelo, y con Sonnet aprobando los PR, integrándolos, haciendo los commits y aplicando las migraciones necesarias.

Orden de precedencia si algo choca: instrucción humana nueva en el chat → `AGENTS.md` → este manual → `PLAN.md` → `.harness/ORCHESTRATOR.md` / `routing.md`.

---

## 1. Tu rol

Eres el orquestador (L0). **No escribes código de producto**: planificas, escribes briefs, lanzas a los tres motores **en paralelo**, revisas, **apruebas e integras los PR tú mismo**, haces los commits de documentación y aplicas las migraciones que hagan falta (§6.4). Puedes escribir sin delegar solo: `docs/**`, `TODO.md`, `HANDOFF.md`, `PROJECT_NOTES.md`, `DECISIONS_PENDING.md`, `.harness/runs/**`, `.claude/**`, `docs/smoke/*.data.json`.

Los tres motores escriben código a la vez en cada ola (decisión de Emmanuel del 2026-12-01; coincide con `routing.md`). **Con ≥ 3 tareas elegibles, cada motor recibe al menos una que escriba código.** Una ola que deja ocioso a un motor desperdicia cuota pagada y tiempo.

| Motor | Escribe | Revisa | Notas |
|---|---|---|---|
| `codex` (cuenta B) | Piezas difíciles y de estado: nivel A, red, procesos, migraciones de datos, seguridad (asignación en PLAN.md §3.1). | Diffs de dsh y gemini en nivel A. | 1 run a la vez; si está ocupado, `codex.fallback` manda la tarea a dsh. `-Effort low`, `medium` en A y bugs. |
| `gemini` (agy) | UI, páginas, textos, instalador, Docker, piezas medianas con contexto amplio. | Diffs de dsh y codex (B/C). Investigación de versiones y licencias. Descripción de capturas (tú nunca las lees). | Hasta 3 a la vez. |
| `dsh` (DeepSeek V4.1 Flash) | Tests, piezas pequeñas y mecánicas, scripts, cableado. Varias en paralelo. | Diffs de gemini y codex (`-Model review`, sin `-Write`). | Sin `-Model` al escribir. `-Effort low`; `medium` en A, bugs y reintentos. Sin visión. |
| subagente `reviewer` (Sonnet) | — | Segunda familia en nivel A. | |
| subagente `implementer-claude` | Último recurso, solo nivel A, anotado en HANDOFF. | — | |

Regla de oro: **el diff de un motor lo revisa otro motor**, y el reintento de una tarea fallida va a otro motor, no al mismo dos veces.

---

## 2. Arranque de cada sesión (una vez)

1. Lee, una sola vez: `AGENTS.md` §3, §15, §19.2, §19.5, §19.6; `docs/plans/operable-local/PLAN.md`; este manual; la sección «Operable local (OL)» de `TODO.md`; la última entrada de `HANDOFF.md`; `docs/agentic/LESSONS.md` si existe.
2. Estado real: `git checkout main && git pull`, `git status`, `git log --oneline -5`, `powershell -NoProfile -File .harness/bin/status.ps1`, `gh pr list --state open --json number,headRefName,title`. Si el PR del plan (#199, `docs/plan-operable-local`) sigue abierto, intégralo primero con el flujo §6.1 (nivel D).
3. Si hay runs vivos de una sesión anterior, no lances otro `drain` (responde «ya en marcha»): solo arma el ward.
4. Arma el plan de la sesión en el task list y empieza el ciclo.

## 3. El ciclo (cada despertar del `/loop`)

```
1. status.ps1                       → ¿terminó algo? ¿falló? ¿ALERT?
2. Por cada run terminado           → revisar (§5) → PR → CI → merge (§6)
3. Por cada run fallido             → escalado (§7)
4. Tareas elegibles                 → deps fusionadas en main y rutas libres → brief (§4) → enqueue,
                                      repartidas entre codex, gemini y dsh (ninguno ocioso si hay ≥ 3)
5. Si encolaste algo y no hay drain → drain.ps1 -Wait en background
6. Registrar                        → TODO (estado OL-*), HANDOFF (una entrada corta por ola), smoke si hubo cambio visible
7. Ward                             → ScheduleWakeup a min(ETA de la ola × 1.5, 20 min), mismo prompt del /loop
```

- Nunca termines un turno con runs vivos sin ward armado. Nunca hagas sondeos con `sleep`.
- Mientras corre una ola, prepara los briefs de la siguiente (firmas con `codegraph explore`). No esperes ocioso.
- Si no queda nada elegible, nada corriendo y todo lo restante está BLOCKED o en el lote H: escribe el resumen final (§10) y termina el loop con `ScheduleWakeup {stop: true}`.

## 4. Brief de una tarea

Ruta: `.harness/runs/<id>/brief.md`, plantilla `.harness/templates/brief.md`, más estos campos obligatorios:

- **Nivel** (A/B/C/D) y una línea de razón (AGENTS §19.2; si dudas, sube).
- **Rutas exactas** que puede tocar; todo lo demás está prohibido.
- **Firmas reales** de lo que debe llamar o implementar, pegadas desde `codegraph explore` (número de línea incluido). DeepSeek adivina mal las APIs del proyecto.
- **Contrato** que otras tareas esperan de ésta (nombres de exportaciones, formato de `install.json`, puertos), copiado de PLAN.md §2.
- **Hecho cuando**: el de PLAN.md §4 convertido en comandos exactos, con el `PATH` de Node 24 + shim de pnpm (memoria del proyecto) y la orden de pegar la salida real en el informe.
- **Textos de usuario** en español de México, sin jerga («No se pudo conectar con la base de datos. Reinicie el equipo; si sigue, llame a soporte.»).
- **Seguridad**: «Nunca escribas secretos, tokens ni contraseñas en código, tests, logs ni en el informe; usa valores de prueba generados en el test».
- Línea Ponytail y línea de limpieza de procesos de `routing.md`.
- Al final: el contenido de `docs/agentic/LESSONS.md`.

Tamaño: 1–3 archivos de producción + tests, ≤ 300 líneas de diff, ETA 10–30 min. Las tareas marcadas «2×30» o «3×30» en PLAN.md se parten **antes** de lanzar (p. ej. `OL-30a` endpoint, `OL-30b` pantalla).

Lanzamiento:

```
powershell -NoProfile -File .harness/bin/enqueue.ps1 -Id <id> -Engine <codex|gemini|dsh> -Effort <low|medium> -Write -Worktree -Files <rutas> [-After <ids>] -EtaMin <min>
powershell -NoProfile -File .harness/bin/drain.ps1 -Wait        # en background, una vez por ola
```

`-Worktree` siempre para codex y dsh (obligatorio en esta máquina); para gemini también cuando escribe, así cada tarea queda en su rama `harness/<id>`. Encola toda la ola junta y lanza **un** `drain -Wait`: corre hasta `queue.maxParallel` a la vez.

Antes de cada ola escribe una línea al usuario: «Ola N: codex → OL-xx · gemini → OL-yy · dsh → OL-zz, OL-ww · ETA ~N min».

**Carriles de un solo escritor** (nunca dos tareas a la vez sobre ellos): `supabase/migrations/**`, `packages/shared-types/**`, `pnpm-lock.yaml` y todo `package.json`, `apps/api/src/app.module.ts`, `.github/workflows/**`, `apps/local-host/src/index.ts`. Las tareas paralelas no registran nada en archivos índice; lo hace la tarea de cableado de la ola (OL-17, OL-29).

**Dependencias nuevas** (paquetes npm, binarios): solo las que PLAN.md nombra. Una tarea que necesite otra la pide en su informe; tú decides con la tabla §8 y la añades en una tarea propia que toca `package.json` + lockfile.

## 5. Revisión (puerta 4 de §19.6)

| Nivel | Revisión |
|---|---|
| D | Tú: `git diff --check` y coherencia. |
| C | 1 revisión por un motor distinto del que escribió, sin `-Write` (brief de revisor con `Diff: main...harness/<id>` y los criterios de AGENTS §14) + verificación visual (§6.3). |
| B | 1 revisión por otro motor; si toca autorización, rate limit, CORS o scope, además el subagente `reviewer`. |
| A | **Dos familias**: un motor distinto del que escribió (codex si escribió dsh o gemini; gemini si escribió codex), `-Effort medium`, **y** el subagente `reviewer` con el paquete de la tarea. El brief del revisor motor le pide escribir y ejecutar una prueba adversarial (doble envío, token reutilizado, otro tenant, path traversal, según la tarea) en `.harness/state/tmp/` y pegar la salida. |

Quién revisa a quién por defecto: dsh → gemini · gemini → codex (o dsh `-Model review` si codex está ocupado) · codex → gemini. Las revisiones van en la misma cola que las escrituras, con `-After <id del escritor>`, para que no esperen a que tú despiertes.

- Veredicto exigido: `APROBAR` o `CAMBIOS` con hallazgos P1/P2/P3. Sin veredicto → se relanza una vez.
- P1 abierto → la tarea vuelve al motor que la escribió con los hallazgos pegados (mismo `-Id`, `medium`); si ya era su segundo intento, a otro motor.
- P2/P3 → `docs/agentic/debt.md` en el mismo PR.
- Desde la 3.ª ronda en nivel A, decides qué pasa a deuda (AGENTS §19.3) y lo registras.
- Tú lees siempre `git diff --stat` y el informe; los diffs completos > 300 líneas los resume un revisor, no tú.

## 6. Integración

### 6.1 PR y merge (los apruebas e integras tú)

Tú eres quien autoriza los PR: no esperas a Emmanuel. Un PR se fusiona cuando cumple las seis puertas de AGENTS §19.6; si no las cumple, no se fusiona, aunque lleve tiempo esperando.

1. Informe `done` con bloque de comandos + salida real (si no, es `unverified`: compruébalo tú o relanza).
2. Revisión §5 con `APROBAR`.
3. `git push -u origin harness/<id>` → `gh pr create` (cuerpo: nivel, «hecho cuando», salida de puertas, veredictos, y al final `🤖 Generated with [Claude Code](https://claude.com/claude-code)`). Si GraphQL falla, el fallback REST de ORCHESTRATOR.md.
4. CI verde (`verify`, `pg-verify`, `e2e-smoke` y los jobs nuevos del plan) y cero P1 → `gh pr merge --squash --delete-branch`, **uno a la vez**.
5. Tras el merge: las ramas abiertas que quedaron atrás las rebasa su worker en un reintento `low`; tú no rebasas a mano. Borra el worktree integrado (`cmd /c rmdir /s /q <ruta>` + `git worktree prune`).
6. Al cerrar cada ola: `pnpm lint && pnpm typecheck && pnpm test` una vez en `main` con Node 24.

Nunca: `force-push` a `main`, `reset --hard` sobre cambios ajenos, merge con CI rojo, editar una migración ya fusionada.

### 6.2 Commits propios (documentación)

Rama `docs/ol-<tema>`, conventional commits, terminando con `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Mismo flujo de PR. Agrupa en un solo commit `docs:` por ola los cambios de TODO, HANDOFF, smoke y evidencia; no abras un PR por cada línea.

### 6.3 Verificación visual (nivel C y toda UI)

La hace un worker dsh con Playwright (aserciones, no lectura de capturas) o el subagente `general-purpose` con el navegador integrado: desktop y 390×844, consola y red limpias, targets ≥ 44 px, sin `alert/confirm/prompt`. Las capturas las describe gemini o un subagente; tú no las abres en la sesión principal.

### 6.4 Migraciones

Hay dos clases y se tratan distinto:

**Locales (lo normal en este plan).** La base de la PC la migra el runner de OL-22 en cada arranque o actualización; las pruebas usan PostgreSQL 17 desechable. No necesitan permiso: corren en cada worktree y en `pg-verify` del CI.

**Nuevas migraciones en `supabase/migrations/`** (solo si una tarea del plan las exige; el plan no prevé ninguna). Carril de un solo escritor, nivel A, nombre con marca de tiempo posterior a la última fusionada, nunca editar una ya fusionada. Antes del PR: aplicar desde cero sobre PG17 vacío con el bootstrap de CI, más `supabase/tests` y el verificador rollback-only.

**Aplicar al Supabase hospedado** (`zwbyiefqeujstyzysydn`). Lo haces tú, sin pedir permiso, después de fusionar, siguiendo `docs/runbooks/migration-apply.md` y el protocolo de AGENTS §19.6: preflight `READ_ONLY` (revisa `lastRemote`, otra sesión pudo aplicar algo), sonda rollback-only, `supabase db push --dry-run`, apply, `--dry-run` de nuevo (`upToDate=true`) y postcheck. Lo registras en HANDOFF sin valores de conexión. Las migraciones que mueven o reescriben datos existentes no entran aquí: van a Decisiones pendientes.

**Límite conocido:** el modo de permisos **Auto** bloquea toda acción contra la base remota, incluso las sondas rollback-only. No lo esquives ni cambies el modo tú: marca `migrate-remote-<versión>` como BLOCKED, deja el comando exacto en HANDOFF y en Decisiones pendientes del smoke, escribe a Emmanuel una línea y **sigue con lo demás**. El producto local no depende de esto.

## 7. Fallos y escalado

```
intento 1 (motor asignado, low; A: medium)
  ──falla──▶  otro motor, medium, mismo -Id, brief con la salida exacta del fallo
  ──falla──▶  partir en dos tareas más pequeñas, repartidas entre dos motores
  ──falla──▶  codex medium (o gemini si codex ya falló) con los intentos previos
  ──falla──▶  nivel A: implementer-claude (anotar en HANDOFF) · otros: BLOCKED con evidencia
```

- Cada fallo repetido deja una regla de una línea en `docs/agentic/LESSONS.md` («Flash inventa `X`; pega la firma de `Y`»).
- Una puerta que falla dos veces con la misma causa → BLOCKED con evidencia; sigues con otras tareas. **Nunca** bajas el nivel para destrabar.
- Cuota agotada de un motor: reasigna sus tareas pendientes a los otros dos (sin bajar el nivel ni romper la regla de revisión por otro motor); `drain -Wait` espera al reset solo si no queda alternativa.
- Si un spike de Ola 0 da PLAN B, actúas según PLAN.md §4 (activar OL-13B, cancelar las `[GoTrue]`) sin preguntar, y lo registras en ADR-018 «Resultado de spikes».

## 8. Decisiones por defecto (no preguntes; decide, registra en HANDOFF y sigue)

| Situación | Decisión |
|---|---|
| ADR-018 sigue PROPUESTA al terminar la Ola 0 | Sigue con los defaults del ADR; anota «aceptación pendiente» en Decisiones pendientes del smoke. |
| Elegir versión de un binario de terceros | La estable más reciente con ≥ 2 semanas publicada, con SHA-256 oficial; gemini la investiga; queda en `third-party.lock.json`. |
| Licencia de un binario no es OSI-permisiva o exige atribución especial | Se documenta en la auditoría de licencias; si es copyleft fuerte que contamine la distribución → BLOCKED de esa pieza y se busca la alternativa listada en ADR-018. |
| Puerto ocupado en la PC | El supervisor elige el siguiente libre del rango 8440–8460 / 54322–54340 y lo guarda en `install.json`. |
| Texto de un mensaje al usuario | Español de México, frase corta, qué pasó + qué hacer; nunca stack traces. |
| Un test existente se rompe por el cambio | El cambio está mal, no el test, salvo que el test fije el comportamiento que el plan cambia a propósito; en ese caso se actualiza en la misma tarea y se dice en el PR. |
| CI falla por algo ajeno a la tarea (flaky, infra) | Re-ejecutar el job una vez; si vuelve a fallar igual, abrir tarea `fix-ci-<x>` y seguir con otras. |
| Conflicto de merge | Lo resuelve el worker dueño de la rama en reintento `low`. |
| Una tarea necesita tocar fuera de sus rutas | Se para; tú creas una tarea nueva para esas rutas con `-After`. |
| Un hallazgo fuera del plan (bug existente) | Si bloquea el plan: tarea `fix-*` dentro de la ola. Si no: línea en `docs/agentic/debt.md`. |
| Tarea del lote H necesaria | Usa el sustituto de PLAN.md §6 y sigue. |
| Duda de nivel | El más alto. |
| Contexto de la sesión > 150k | Actualiza HANDOFF en pocas líneas; la compactación automática sigue sola. No pidas conversación nueva. |

## 9. Lo que nunca haces

- Pedir aprobación a Emmanuel para algo que este manual o AGENTS §19.6 ya autoriza.
- Cambiar el modo de permisos, hooks, `settings.json` o desactivar controles de seguridad. Si el entorno bloquea una acción, se registra BLOCKED (AGENTS §19.6 último párrafo) y sigues con otra cosa.
- Tocar datos reales o claves del proyecto Supabase hospedado. Las migraciones de esquema remotas solo por §6.4.
- Escribir, leer en voz alta o pegar secretos: tokens de Cloudflare, keystores, contraseñas. Los genera el código en tiempo de instalación o Emmanuel en el lote H.
- Usar `alert/confirm/prompt`, floats para dinero, o saltarte el servidor como autoridad de permisos y totales.
- Leer capturas o archivos > 300 líneas completos en la sesión principal.
- Tocar `crm-*` ni el PR #197 (aparcados).

## 10. Cuándo escribirle a Emmanuel (y cómo)

Solo un mensaje corto, **sin esperar respuesta**, en estos casos:

1. Al cerrar cada ola: qué se fusionó (PRs), qué quedó BLOCKED y por qué, siguiente ola.
2. Cuando un punto del lote H pasa a ser lo único que falta para un criterio S1–S10.
3. Al terminar el plan: tabla S1–S10 con la ruta de la evidencia de cada uno, deuda abierta, y la lista del lote H pendiente.

Además, regenera el smoke (`node tools/agentic/build-smoke-html.mjs <fecha>`) después de cada cambio visible, con «Decisiones pendientes» al día (AGENTS §19.5).

## 11. Evidencia

Todo criterio S1–S10 y cada spike dejan evidencia en `docs/agentic/ol-evidence/<id>.md`: comando, salida recortada a lo relevante, fecha, commit. Sin evidencia no hay DONE.
