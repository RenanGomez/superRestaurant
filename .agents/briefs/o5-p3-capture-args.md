# Brief o5-p3-capture-args (nivel B, escritor: dsh)

Trabajas en un worktree (rama `harness/o5-p3-capture-args`). No hagas commit ni push. NO ejecutes PostgreSQL, ni `verify:capture-schema:rollback`, ni nada que conecte a una base.

Tu mensaje final **es** el informe (se guarda tal cual): máximo 15 líneas con la verificación y un bloque de salida real.

## Objetivo

Cerrar la deuda P2/P3 de `docs/agentic/debt.md` («`verify:capture-schema:rollback` cae en modo remoto con argumentos extra»): hoy `apps/api/src/operations/run-capture-schema-verification.ts:15` hace

```ts
const localOnly = process.argv.slice(2).join(" ") === "--local-disposable-only";
```

así que `--local-disposable-only --loquesea` **no** es local y el verificador se va al remoto en vez de rechazar. Hay que fallar cerrado.

## Cambio exacto

1. **Nuevo** `apps/api/src/operations/capture-schema-verification-mode.ts`:

```ts
export const CAPTURE_VERIFICATION_MODES = Object.freeze(["local", "remote"] as const);
export type CaptureVerificationMode = (typeof CAPTURE_VERIFICATION_MODES)[number];

/**
 * Exactly one argument is accepted: `--local-disposable-only` runs the historical verifier on a
 * brand-new disposable local cluster; `--remote-only` runs it rollback-only against the configured
 * remote. Anything else (no argument, extra arguments, unknown flags) is rejected so a typo can
 * never silently hit the remote database.
 */
export function parseCaptureVerificationMode(argv: readonly string[]): CaptureVerificationMode | undefined {
  if (argv.length !== 1) return undefined;
  if (argv[0] === "--local-disposable-only") return "local";
  if (argv[0] === "--remote-only") return "remote";
  return undefined;
}
```

(Respeta el estilo del repo: funciones puras, `readonly`, `Object.freeze`, comillas dobles.)

2. **Nuevo** `apps/api/src/operations/capture-schema-verification-mode.test.ts` con `node:test` + `node:assert/strict` (mira `apps/api/src/operations/app-api-provisioning-config.test.ts` para el estilo). Casos: `["--local-disposable-only"]` → `"local"`; `["--remote-only"]` → `"remote"`; `[]`, `["--local-disposable-only","--extra"]`, `["--remote-only","x"]`, `["--local"]`, `["--local-disposable-only","--local-disposable-only"]` → `undefined`.

3. `apps/api/src/operations/run-capture-schema-verification.ts`:
   - Sustituye la línea 15 por `const mode = parseCaptureVerificationMode(process.argv.slice(2));` (import relativo `./capture-schema-verification-mode.js`).
   - Añade justo antes de la ejecución final (hoy `if (localOnly) await verifyLocal(); else await verifyRemote();`):

```ts
if (mode === undefined) {
  process.stderr.write(`${JSON.stringify({ code: "CAPTURE_VERIFICATION_ARGUMENTS_REJECTED", stage: "arguments", status: "failed" })}\n`);
  process.exitCode = 1;
} else if (mode === "local") await verifyLocal();
else await verifyRemote();
```

   - Actualiza el comentario de cabecera (líneas 8–11) para decir que el modo es obligatorio y explícito: `--local-disposable-only` o `--remote-only`; cualquier otra cosa se rechaza antes de leer configuración o conectar.
   - No cambies `readVerificationInput`, `verifyLocal`, `verifyRemote` ni los conteos del catálogo.

4. `apps/api/package.json`: en la cadena del script `test`, añade `node .test-dist/operations/capture-schema-verification-mode.test.js` justo después de `node .test-dist/operations/run-migration-preflight.test.js`. No toques ninguna otra línea de ese archivo (otro worker edita la misma cadena; tu única línea es esa).

5. `docs/runbooks/customer-directory-verification.md`: el comando de ejemplo lanza el módulo sin argumentos (`await import('./apps/api/dist/operations/run-capture-schema-verification.js')`) y ahora se rechazaría. Añade `process.argv.push('--remote-only');` inmediatamente antes del `await import(...)` y una frase en el párrafo que precede al bloque: el verificador exige `--remote-only` o `--local-disposable-only` y rechaza cualquier otro argumento.

## Hecho cuando

```
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
```

y, si puedes compilar, la prueba nueva:

```
cd apps/api; npx tsc --project tsconfig.test.build.json; node .test-dist/operations/capture-schema-verification-mode.test.js
```

Además, la comprobación de que **no** se conecta nada al rechazar (esto sí puedes correrlo, no toca base):

```
node --input-type=module -e "process.argv=['node','x','--bogus']; await import('./apps/api/dist/operations/run-capture-schema-verification.js')"
```

debe imprimir `{"code":"CAPTURE_VERIFICATION_ARGUMENTS_REJECTED","stage":"arguments","status":"failed"}` y salir con código 1 (requiere `pnpm --filter @super-restaurant/api run build` antes).

Si `pnpm` no resuelve en tu worktree por falta de `node_modules`, dilo con el error literal y entrega el diff igualmente. Pega siempre la salida real; nada de "debería".
