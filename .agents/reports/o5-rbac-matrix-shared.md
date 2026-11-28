Estado: BLOQUEADO — implementación hecha; puertas de ejecución sin verificar.
Archivos: packages/shared-types/src/index.ts, packages/shared-types/src/rbac-policy.runtime.test.ts, packages/shared-types/package.json, apps/api/src/auth/rbac-policy.ts.
Verificación (salida real):
```text
pnpm --filter @super-restaurant/api run test
Scope: all 11 workspace projects
[ERR_PNPM_META_FETCH_FAIL] GET https://registry.npmjs.org/pnpm: fetch failed
[WARN] GET https://registry.npmjs.org/typescript/-/typescript-6.0.3.tgz error (ECONNREFUSED). Will retry in 10 seconds. 2 retries left.
git grep -n "RBAC_ROLE_PERMISSIONS_V1" -- apps/api/src
apps/api/src/auth/rbac-policy.ts:3:export { RBAC_ROLE_PERMISSIONS_V1, rolesGrantPermission } from "@super-restaurant/shared-types";
```
NO VERIFICADO: test/lint/typecheck de shared-types y test/lint/typecheck de API: pnpm intentó instalar dependencias, la red rechazó las descargas y se interrumpieron los reintentos.
Desviación: CodeGraph no disponible; inspección dirigida con rg y git grep. Sin commit ni push.
