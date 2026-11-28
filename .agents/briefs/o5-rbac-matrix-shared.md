# Brief o5-rbac-matrix-shared (nivel B, escritor: codex)

Trabajas en un worktree (rama `harness/o5-rbac-matrix-shared`). No hagas commit, no hagas push, no toques Supabase ni migraciones. Alcance cerrado a los archivos del apartado «Archivos».

## Objetivo

Una sola fuente de la matriz RBAC para cliente y servidor. Hoy `RBAC_ROLE_PERMISSIONS_V1` y `rolesGrantPermission` viven en `apps/api/src/auth/rbac-policy.ts`, así que la web no puede saber si un rol lee compras sin copiar listas de roles. Se mueven a `packages/shared-types` (paquete puro, sin NestJS ni infraestructura) y el API los reexporta.

## Archivos (solo estos)

1. `packages/shared-types/src/index.ts` — recibe el contenido movido.
2. `apps/api/src/auth/rbac-policy.ts` — queda como reexport.
3. `packages/shared-types/src/rbac-policy.runtime.test.ts` — nuevo, pruebas del paquete.
4. `packages/shared-types/package.json` — añadir el test nuevo a la cadena del script `test`.
5. `apps/api/src/auth/rbac-policy.test.ts` — solo si hace falta ajustar imports; sus aserciones no se debilitan.

No edites ningún otro archivo. Los 11 importadores de `apps/api/src/auth/rbac-policy.js` deben seguir funcionando sin cambios.

## Cambio exacto

En `apps/api/src/auth/rbac-policy.ts` hoy hay: `allPermissions`, `managerPermissions`, `supervisorPermissions`, `RBAC_ROLE_PERMISSIONS_V1`, `rbacMatrixVersion`, `rolesGrantPermission` y los helpers privados `permissions`, `without`, `parseRoles`.

- Mueve a `packages/shared-types/src/index.ts` **todo** menos `rbacMatrixVersion`, que sigue siendo `RBAC_MATRIX_VERSION` (ya exportado por el paquete).
- Conserva literalmente las listas de permisos de los ocho roles (`owner`, `admin`, `manager`, `supervisor`, `cashier`, `waiter`, `courier`, `kitchen`, `viewer`, `auditor` — son las claves de `MembershipRoleCode`): ni un permiso añadido ni quitado. `Object.freeze` en cada arreglo y en el mapa.
- `rolesGrantPermission(roles: unknown, permission: unknown): boolean` mantiene la semántica fail-closed actual: `parseRbacPermissionCode` para el permiso, `parseRoles` para los roles (no array, vacío, más largo que `MEMBERSHIP_ROLE_CODES`, rol desconocido, duplicado o `try/catch` que falle → `false`).
- `apps/api/src/auth/rbac-policy.ts` queda así (nada más):

```ts
import { RBAC_MATRIX_VERSION } from "@super-restaurant/shared-types";

export { RBAC_ROLE_PERMISSIONS_V1, rolesGrantPermission } from "@super-restaurant/shared-types";

export const rbacMatrixVersion = RBAC_MATRIX_VERSION;
```

Si `parser` de roles ya existe exportado en el paquete, reúsalo en vez de duplicarlo; si no, deja el helper privado en `index.ts`.

## Pruebas

`packages/shared-types/src/rbac-policy.runtime.test.ts` con `node:test` + `node:assert/strict`, importando de `./index.js` (mira `packages/shared-types/src/index.runtime.test.ts` para el estilo y los helpers `expectEqual`). Casos obligatorios:

- las diez claves de `MEMBERSHIP_ROLE_CODES` existen y cada lista está congelada y sin duplicados;
- `catalog.read`: cierto para `owner`, `admin`, `manager`, `supervisor`, `cashier`, `waiter`, `viewer`, `auditor`; falso para `kitchen` y `courier`;
- `catalog.manage`: cierto **solo** para `owner`, `admin`, `manager`;
- entradas hostiles: `undefined`, `null`, `[]`, `["owner","owner"]`, `["invented"]`, `"owner"` (string suelto) y un `Proxy` con getter que lanza → `false`;
- `rolesGrantPermission(["viewer","cashier"], "payments.collect") === true` (combina roles).

Añade el archivo a la cadena del script `test` de `packages/shared-types/package.json` justo después de `node .test-dist/index.runtime.test.js` (la cadena compila con `tsc --project tsconfig.test.build.json`, así que el nombre debe acabar en `.runtime.test.ts`).

## Hecho cuando

```
pnpm --filter @super-restaurant/shared-types run test
pnpm --filter @super-restaurant/shared-types run lint
pnpm --filter @super-restaurant/shared-types run typecheck
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
pnpm --filter @super-restaurant/api run test
```

todo en verde, y `git grep -n "RBAC_ROLE_PERMISSIONS_V1" -- apps/api/src` solo muestra el reexport y los importadores (no una segunda copia de la matriz).

Pega la salida real (comando y extracto, no paráfrasis) en el informe. Si un test del API tarda más de lo razonable por causas ajenas, dilo con la línea exacta del fallo; no lo des por bueno.

## Informe

Escríbelo en `agents_out/reports/o5-rbac-matrix-shared.md` (el harness lo mueve a `.agents/reports/`). Máximo 15 líneas: qué archivos tocaste, la verificación con su bloque de salida, y cualquier desviación. Nada de `git push`, `merge`, `rebase` ni cambios fuera de los cinco archivos.
