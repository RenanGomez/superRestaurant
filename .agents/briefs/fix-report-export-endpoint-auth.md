# Brief fix-report-export-endpoint-auth (nivel B, escritor: codex)

Segundo intento sobre el mismo archivo. Trabajas en el repo del orquestador (rama `feat/o7-report-export-csv`), **no** en un worktree. **No hagas commit.** Alcance cerrado a `apps/api/src/reports.export.test.ts`.

## Estado real (ya compila)

`tsc --project apps/api/tsconfig.test.build.json` → exit 0. `typecheck` y `lint` → 0.

## Fallo real (salida literal del gate)

```
not ok 1 - CSV uses serializer, sets download headers and supports BOM
  error: 'Unauthorized Exception'
  stack: authenticationRequired (auth/authentication.js:263:12)
         SupabaseAuthGuard.canActivate (auth/authentication.js:146:19)
         authenticatedRequest (reports.export.test.js:24:17)
```

2 de 3 tests fallan por lo mismo; el tercero (límites) pasa porque no usa el guard.

## Por qué falla

`SupabaseAuthGuard.canActivate` rechaza en dos puntos:

- **línea 144**: `parseBearerAuthorization(request.headers?.authorization)` devolvió `undefined`. Acepta solo `/^Bearer ([^\s]+)$/iu` y el token debe tener **≥ 20 y ≤ 8192 caracteres sin espacios** (`isBoundedAccessToken`).
- **línea 167**: `verifier.verifyAccessToken(token)` lanzó o devolvió algo que `normalizePrincipal` rechaza. El principal válido es `{ actorId: <uuid> }` y el objeto no puede traer claves de más.

## Receta (mínima, sin tocar producto)

El guard toma `policy` como tercer parámetro **opcional**: `new SupabaseAuthGuard(verifier, new Reflector())` usa los valores por defecto de `readRateLimitPolicy(process.env)`.

```ts
const guard = new SupabaseAuthGuard(
  { verifyAccessToken: async () => ({ actorId }) },
  new Reflector(),
);
const request = { headers: { authorization: `Bearer ${"t".repeat(40)}` } };
const context = {
  getClass: () => ReportsController,
  getHandler: () => ReportsController.prototype.daySummaryExport,
  switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({ setHeader: () => undefined }) }),
} as unknown as ExecutionContext;
await guard.canActivate(context);
// ahora `request` lleva el principal y se puede pasar al handler
```

- `AUTH_PRINCIPAL_VERIFIER` es un `Symbol` inyectable; aquí basta un objeto con `verifyAccessToken` con esa forma (`AuthPrincipalVerifierPort`).
- Ajusta el tipo del handler si `daySummaryExport` no es público en el prototipo (usa la referencia real del método que añadiste).
- Si `normalizePrincipal` exige algo más que `actorId`, **dilo en el informe** y adapta el stub a lo que exige (léelo en `apps/api/src/auth/authentication.ts:239`), no relajes la validación.
- No añadas un bypass al guard en producción ni exports nuevos de símbolos.

## Hecho cuando

```
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json
node .test-dist/reports.export.test.js          # 3/3 pass, fail 0
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
```

## Reglas

- No commit, no push, no Supabase, no tocar `reports.controller.ts` ni `reports.ts` (si el test revela un defecto real ahí, repórtalo antes de cambiarlo).
- Informe en `.agents/reports/fix-report-export-endpoint-auth.md`, máximo 12 líneas, con la salida real de los cuatro comandos.
