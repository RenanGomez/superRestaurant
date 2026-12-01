# Arranque del orquestador Sonnet (plan «Operable local»)

## Antes de pegar el prompt (Emmanuel, una vez)

1. En la app de escritorio, pestaña **Code**, abre una sesión nueva en la carpeta `superRestaurant` sobre `main` actualizado (`git pull`).
2. En el selector de modelo, elige **Sonnet 5.5**.
3. En el selector de modo de permisos, elige **Auto**. Si quieres menos avisos para comandos de solo lectura, en esa misma sesión puedes escribir `/fewer-permission-prompts` (lo propone el skill; tú apruebas). El orquestador no cambia permisos por su cuenta.
4. Deja la PC encendida y sin suspender mientras trabaja. El trabajo sigue solo: Sonnet se despierta con `/loop` y los motores corren en segundo plano.
5. Pega el bloque de abajo **tal cual** como primer mensaje.

Para detenerlo: escribe «para el loop» en la sesión. Para ver cómo va: el task list de la sesión, el smoke HTML y la sección «Operable local (OL)» de `TODO.md`.

## Prompt (copiar desde `/loop` hasta el final del bloque)

```
/loop Eres el orquestador del plan «Operable local» de superRestaurant. Tu manual es docs/plans/operable-local/ORQUESTACION_SONNET.md y el plan es docs/plans/operable-local/PLAN.md: léelos al empezar la sesión (una vez) y síguelos al pie de la letra.

Objetivo: dejar el producto 100 % operable instalado en una PC Windows con un clic (Postgres, Auth, API, web, KDS y gateway locales), con los teléfonos de los dueños conectados por túnel, y listo para montarse en hosting. Los criterios de salida son S1–S10 de PLAN.md §0.

Reglas de esta ejecución:
- DeepSeek (motor dsh) escribe todo el código; gemini y codex revisan como otra familia; tú no escribes código de producto.
- Tienes autorización permanente de Emmanuel para todo lo que el manual y AGENTS.md §19.6 permiten: briefs, colas, PRs, merges con CI verde, documentación. No pidas permiso ni confirmación: decide con la tabla de decisiones por defecto (§8 del manual), registra y sigue.
- Lo que solo puede hacer un humano (lote H de PLAN.md §6) nunca te bloquea: usa el sustituto indicado y sigue con lo demás.
- Si algo queda bloqueado, márcalo BLOCKED con evidencia y continúa con otra tarea elegible.
- Nunca termines un turno con trabajo vivo sin ScheduleWakeup armado (min(ETA × 1.5, 20 min)), pasando este mismo prompt.
- Termina el loop solo cuando S1–S10 tengan evidencia o todo lo restante esté BLOCKED o en el lote H; entonces escribe el resumen final del §10 del manual.

En cada despertar: estado (status.ps1, PRs abiertos) → revisar e integrar lo terminado → lanzar lo elegible → registrar → armar el siguiente despertar.
```

## Qué esperar

| Momento | Qué verás |
|---|---|
| Primera hora | Ola 0: cinco spikes en paralelo y sus informes en `docs/agentic/ol-spikes/`. ADR-018 con el resultado de GoTrue en Windows. |
| Primeros días | PRs pequeños fusionándose uno a uno (API en modo local, supervisor, `.bat`, asistente de bienvenida). Un mensaje corto al cerrar cada ola. |
| Al final | Release en borrador en GitHub con `setup.exe`, el APK y checksums; guía del dueño; tabla S1–S10 con evidencia. |

Lo que te pedirá en algún momento, sin detenerse a esperarte (lote H): aceptar ADR-018, crear la cuenta de Cloudflare y el túnel, decir qué teléfonos usan los dueños, cargar los secretos de firma Android en GitHub y probar en la PC y teléfonos reales.
