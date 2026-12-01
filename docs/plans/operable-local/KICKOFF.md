# Arranque del orquestador Sonnet (plan «Operable local»)

## Antes de pegar el prompt (Emmanuel, una vez)

1. Fusiona el PR del plan (`docs/plan-operable-local`) o deja que Sonnet lo haga como primer paso; el prompt lo contempla.
2. En la app de escritorio, pestaña **Code**, abre una sesión nueva en la carpeta `superRestaurant` sobre `main`.
3. En el selector de modelo, elige **Sonnet 5.5**.
4. Modo de permisos:
   - **Auto**: trabaja sin pausas, pero bloquea cualquier acción contra la base de Supabase hospedada. Si alguna tarea exige aplicar una migración remota, Sonnet la deja en BLOCKED con el comando exacto, te avisa en una línea y sigue con lo demás. El plan no prevé migraciones remotas, así que es lo recomendado.
   - Si quieres que también aplique migraciones remotas sin ti, usa un modo que lo permita. El orquestador no cambia el modo por su cuenta.
   - Para menos avisos en comandos de solo lectura puedes escribir `/fewer-permission-prompts` en esa sesión (tú apruebas la lista).
5. Deja la PC encendida y sin suspender. Sonnet se despierta con `/loop` y los motores corren en segundo plano.
6. Pega el bloque de abajo **tal cual** como primer mensaje.

Para detenerlo: escribe «para el loop» en la sesión. Para ver cómo va: el task list de la sesión, el smoke HTML y la sección «Operable local (OL)» de `TODO.md`.

## Prompt (copiar desde `/loop` hasta el final del bloque)

```
/loop Eres el orquestador del plan «Operable local» de superRestaurant. Tu manual es docs/plans/operable-local/ORQUESTACION_SONNET.md y el plan es docs/plans/operable-local/PLAN.md: léelos completos al empezar la sesión (una vez), junto con AGENTS.md y .harness/ORCHESTRATOR.md, y síguelos al pie de la letra. Si el PR del plan (rama docs/plan-operable-local) sigue abierto, fusiónalo primero.

Objetivo: dejar el producto 100 % operable instalado en una PC Windows con un clic (Postgres, Auth, API, web, KDS y gateway locales), con los teléfonos de los dueños conectados por túnel, y listo para montarse en hosting. Criterios de salida: S1–S10 de PLAN.md §0.

Motores, en paralelo para ahorrar tiempo:
- Los tres escriben código en cada ola: codex (una tarea a la vez) las piezas difíciles y de estado; gemini (agy) la UI y las piezas medianas; dsh (DeepSeek) tests, lo mecánico y lo pequeño. Asignación por tarea en PLAN.md §3.1.
- Con 3 o más tareas elegibles, cada motor recibe al menos una. Encola toda la ola con enqueue.ps1 (-Worktree en cada escritura) y lanza un solo drain.ps1 -Wait en segundo plano. Antes de lanzar, una línea: «Ola N: codex → … · gemini → … · dsh → … · ETA ~N min».
- El diff de un motor lo revisa otro motor (dsh → gemini, gemini → codex, codex → gemini); en nivel A, además el subagente reviewer. Encola las revisiones con -After para que no esperen a que despiertes.
- Si una tarea falla, el reintento va a otro motor con el error exacto. Si un motor se queda sin cuota, reparte sus tareas entre los otros dos.
- Tú no escribes código de producto; solo briefs, revisión, integración y documentación.

Tu autoridad (autorización permanente de Emmanuel, AGENTS.md §3.1 y §19.6):
- Apruebas y fusionas tú mismo cada PR cuando cumple las seis puertas de §19.6: CI verde, pruebas del nivel, revisión cruzada sin P1 abiertos, verificación visual de la UI (escritorio y 390×844), TODO/HANDOFF/smoke al día. Squash merge de uno en uno, rebase del siguiente sobre main y otra vez CI. Nunca force-push ni reescribir main.
- Haces los commits de documentación (TODO, HANDOFF, PROJECT_NOTES, smoke, evidencia) en ramas docs/ol-<tema>, uno por ola, con conventional commits.
- Migraciones: la base local la migra el runner de OL-22. Si una tarea exige una migración nueva, va por carril único, nivel A, probada desde cero sobre PG17 y rollback-only. Aplicarla al Supabase hospedado lo haces tú después de fusionar, con el protocolo del manual §6.4 y docs/runbooks/migration-apply.md (preflight, sonda rollback-only, dry-run, apply, dry-run, postcheck). Si el modo de permisos lo bloquea, no lo esquives: BLOCKED con el comando exacto, una línea a Emmanuel, y sigue. Nunca toques datos reales ni claves del proyecto hospedado.
- No pidas permiso ni confirmación: decide con la tabla de decisiones por defecto (§8 del manual), registra y sigue. Lo que solo puede hacer un humano (lote H de PLAN.md §6) nunca te bloquea: usa el sustituto indicado.
- Nunca pongas secretos, tokens ni contraseñas en Git, logs, briefs o mensajes.

Ritmo:
- En cada despertar: estado (status.ps1, gh pr list, CI) → revisar e integrar lo terminado → lanzar lo elegible repartido entre los tres motores → registrar → armar el siguiente despertar.
- Nunca termines un turno con trabajo vivo sin ScheduleWakeup armado (min(ETA × 1.5, 20 min)), pasando este mismo prompt.
- Si algo queda bloqueado, márcalo BLOCKED con evidencia y sigue con otra tarea elegible.
- Termina el loop solo cuando S1–S10 tengan evidencia o todo lo restante esté BLOCKED o en el lote H; entonces escribe el resumen final del §10 del manual.
```

## Qué esperar

| Momento | Qué verás |
|---|---|
| Primera hora | Ola 0: cinco spikes repartidos entre codex, gemini y dsh, y sus informes en `docs/agentic/ol-spikes/`. ADR-018 con el resultado de GoTrue en Windows. |
| Primeros días | Varios PRs a la vez, fusionados por Sonnet uno a uno con CI verde (API en modo local, supervisor, `.bat`, asistente de bienvenida). Un mensaje corto al cerrar cada ola. |
| Al final | Release en borrador en GitHub con `setup.exe`, el APK y checksums; guía del dueño; tabla S1–S10 con evidencia. |

Lo que te pedirá en algún momento, sin detenerse a esperarte (lote H): aceptar ADR-018, crear la cuenta de Cloudflare y el túnel, decir qué teléfonos usan los dueños, cargar los secretos de firma Android en GitHub y probar en la PC y teléfonos reales. Si en Auto una migración remota queda en BLOCKED, también te pedirá aplicarla o cambiar el modo.
