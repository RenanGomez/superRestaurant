# Lecciones del loop autonomo

Maximo 150 lineas, curado por el orquestador. Cada fallo de CI repetido, hallazgo
P1/P2 de revision o tarea `parked` produce una regla concreta. Las reglas se
incluyen en `docs/agentic/WORKER_RULES.md` para todos los workers.

## Reglas activas

- En los briefs, los comandos de test se ejecutan con el cwd del paquete (`pnpm --filter X exec ...` corre en `apps/web`, etc.): usa rutas relativas al paquete (`node .test-dist/lib/...`), no a la raíz del worktree.
- dsh agota el turno si encadena demasiadas puertas: una sola cadena de verificación al final, y el informe se emite aunque quede algo `NO VERIFICADO`.
- Ningún worker commitea: el orquestador commitea, publica y fusiona desde el worktree.
- Si `gh pr create` falla con un error GraphQL transitorio, verifica `gh pr list --head <rama>` y usa el endpoint REST `gh api .../pulls`; no repitas la mutación.
- codex `0.163.0` en Windows con `--sandbox workspace-write` sobre la **raíz del repo** se cuelga preparando el sandbox (reproducido: `>150 s`; en un worktree limpio o en una subcarpeta, `~300 ms`; `read-only` funciona en la raíz). Lánzalo con `-Worktree` o en solo lectura; no esperes al watchdog de 10 min.
- dsh puede morir sin informe (`exit 1`, sin diff): no lo reintentes igual; releva la tarea a gemini y anótalo.
- `page.route` no intercepta el `fetch` de un Server Component (RSC) hacia el API: la evidencia de estados de error se obtiene con el API real caído/lento o se documenta como no probada.

## Proceso

- Una leccion por regla, en una sola frase accionable: "en X, siempre Y".
- Si una leccion se repite tres veces, se actualiza la plantilla de brief
  (`docs/templates/CONTEXT_PACKET.md`).
- El digest semanal propone lecciones nuevas y las que deben retirarse; el
  orquestador decide y edita este archivo.
