# Brief rev-local-stack (revisión de otra familia)

## Objetivo
Revisar el PR #196 (rama `harness/local-stack`, commits `a92d5442..d4de4d00`): el stack local desechable
(`tools/agentic/local-stack`), el `port` opcional de `bootstrapHttpApp`, el runbook §14, la siembra y las specs
visuales de clientes/dashboard. Escribe un veredicto; no cambies código.

Tiempo estimado: 15 min. No ejecutes `pnpm install` ni levantes el stack.

Diff: a92d5442..d4de4d00

## Qué comprobar
1. **Seguridad**: el stack solo puede apuntar a una base local desechable (rechaza `SR_TEST_DATABASE_URL`, no lee
   `.env*`, no imprime tokens fuera de `stack.json` con modo 0600); el stub de Auth acepta cualquier contraseña de
   correos fixture y **solo** existe en `tools/`.
2. **Corrección**: `ensureTls` reutiliza el certificado válido y su SAN cubre `127.0.0.1`; `start.mjs` apaga los
   hijos y el clúster en `finally`/señales; `save-sessions.mjs` espera la confirmación de sucursal; el seed usa
   ids/tokens de `stack.json` y falla cerrado sin ellos.
3. **Specs**: la paginación del resumen se prueba con datos reales (cliente en la página 3 y tope de 5 páginas), el
   auditor no ve importes y no se usa `alert/confirm/prompt`; los reintentos por el límite de 60/min están
   documentados y no ocultan fallos del producto (¿podrían?).
4. **Deuda**: el 403 de `sync/devices` se intercepta en el spec; ¿es aceptable o esconde un fallo real de los
   fixtures?

## Formato del result
- `VEREDICTO: APROBAR | CORREGIR`
- Hallazgos P1/P2/P3 con archivo:línea.
- Si no hay hallazgos, dilo explícitamente.
