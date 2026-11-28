# Brief o5-compras-ui-read (nivel C, escritor: gemini)

Trabajas en un worktree (rama `harness/o5-compras-ui-read`). No hagas commit ni push. No ejecutes PostgreSQL ni Playwright. Alcance cerrado a los archivos del apartado «Archivos».

## Objetivo

Un `viewer` o `auditor` debe poder **leer** proveedores, órdenes de compra y su detalle en `/app/inventario` (el API ya se lo autoriza con `catalog.read` desde #131), sin ver ninguna acción de escritura. Hoy el panel no carga nada si el rol no es `owner/admin/manager` (`purchasing-panel.tsx:117,142,167` y el bloque entero envuelto en `{canManage && (…)}` en la línea 269).

## Fuente única de permisos (ya existe)

En `packages/shared-types/src/index.ts` ya viven `RBAC_ROLE_PERMISSIONS_V1` y `rolesGrantPermission(roles: unknown, permission: unknown): boolean` (movidos en el corte anterior, rama `feat/o6-rbac-compras-read`; tu worktree parte de `main`, donde **todavía no están**). Escríbelo como si estuvieran: el orquestador integra tu rama sobre la que ya los tiene.

`rolesGrantPermission` devuelve `false` con entradas mal formadas. Firma: `(roles: unknown, permission: unknown) => boolean`. Permisos relevantes: `"catalog.read"` (lo tienen owner, admin, manager, supervisor, cashier, waiter, viewer, auditor) y `"catalog.manage"` (solo owner, admin, manager).

## Archivos (solo estos)

1. `apps/web/src/lib/inventory-access.ts` — **nuevo**.
2. `apps/web/src/lib/inventory-access.test.ts` — **nuevo**.
3. `apps/web/src/app/app/inventario/page.tsx`.
4. `apps/web/src/app/app/inventario/inventory-workspace.tsx`.
5. `apps/web/src/app/app/inventario/purchasing-panel.tsx`.
6. `apps/web/tsconfig.test.build.json` — añadir los dos archivos nuevos al `include`.
7. `apps/web/package.json` — añadir el test nuevo a la cadena del script `test`.

## 1. Helper nuevo

```ts
import { rolesGrantPermission } from "@super-restaurant/shared-types";

export function canReadPurchases(roles: unknown): boolean {
  return rolesGrantPermission(roles, "catalog.read");
}

export function canManagePurchases(roles: unknown): boolean {
  return rolesGrantPermission(roles, "catalog.manage");
}
```

Documenta en 2–3 líneas por qué: la matriz vive en `shared-types` y el web no copia listas de roles. **Nada** de `new Set([...])` con nombres de rol en este archivo.

## 2. `page.tsx`

- Borra `const MANAGE_ROLES = new Set(["owner", "admin", "manager"]);`.
- Importa el helper con la ruta relativa correcta (`../../../lib/inventory-access`) y calcula:
  - `const canRead = canReadPurchases(membership.roles);`
  - `const canManage = canManagePurchases(membership.roles);`
- Pasa `canRead` a `InventoryWorkspace`. `canManage` sigue gobernando las pestañas de escritura (insumos, almacenes, movimientos, recetas): `catalog.manage` es exactamente `owner/admin/manager`, así que el comportamiento no cambia. Si `canRead` es `false`, redirige igual que hoy no hace falta: no añadas redirects nuevos.

## 3. `inventory-workspace.tsx`

- Añade `readonly canRead: boolean;` a `InventoryWorkspaceProps` y al destructuring.
- Reenvíalo a `<PurchasingPanel … canRead={canRead} canManage={canManage} …>` (línea ~366).
- No cambies el resto de pestañas.

## 4. `purchasing-panel.tsx` (el cambio de verdad)

- Props: añade `readonly canRead: boolean;`.
- Los tres `useEffect` (proveedores ~116, órdenes ~141, detalle ~166) pasan a depender de **`canRead`** en vez de `canManage`, y las dependencias del array se actualizan (`[action, canRead, …]`). Condición de salida: `if (!canRead)` / `if (!canRead || orderId === "")`.
- **Quita el envoltorio** `{canManage && ( … )}` de la línea 269 (y su cierre `)}` en la 395): las secciones «Proveedores» y «Órdenes de compra» se pintan siempre que `canRead` sea cierto. Envuelve el bloque en `{canRead && (<>…</>)}` para no mostrar listas a un rol sin lectura.
- Lo que **sigue** detrás de `canManage` (solo escritura):
  - botón «Nuevo proveedor» (~274);
  - botón «Nueva orden» (~311);
  - el aviso de catálogo incompleto (~327: solo tiene sentido para quien va a crear);
  - `SupplierRow canManage` (editar/activar) y `OrderDetail canManage={canManage && receiveReady}` (recibir).
- El mensaje de cabecera (líneas 253–259) pasa a tres casos:
  - `canManage`: el texto actual («Registra proveedores, crea órdenes y recíbelas contra un almacén.»);
  - `canRead && !canManage`: `"Puedes consultar proveedores y órdenes de compra. Solo un encargado puede crearlos, editarlos o recibirlos."`;
  - `!canRead`: el aviso actual de rol sin permisos (`role="status"`).
- En el vacío de proveedores (~288) la frase `canManage ? " Crea el primero para poder comprar." : ""` se queda como está.
- No toques la lógica de recepción (`receiveReady` exige `deviceStatus === "ready"` y `deviceId !== ""`) ni los diálogos.

## 5. Prueba del helper

`apps/web/src/lib/inventory-access.test.ts` con `node:test` + `node:assert/strict` (mira `apps/web/src/lib/inventory-ui.test.ts`):

- los ocho roles con `catalog.read` (`owner`, `admin`, `manager`, `supervisor`, `cashier`, `waiter`, `viewer`, `auditor`) → `canReadPurchases` `true`;
- `kitchen` y `courier` → `false`;
- `canManagePurchases` `true` solo para `owner`, `admin`, `manager`, y `false` para los otros siete roles del enum;
- entradas hostiles (`undefined`, `null`, `[]`, `["owner","owner"]`, `["invented"]`, `"owner"`, un `Proxy` con getter que lanza) → `false` en ambos helpers;
- combina roles: `["viewer","cashier"]` lee; `["viewer","manager"]` gestiona.

## 6. Registro en las puertas

- `apps/web/tsconfig.test.build.json`: añade `"src/lib/inventory-access.ts"` y `"src/lib/inventory-access.test.ts"` al `include`s (no al segundo `tsc --ignoreConfig` de la cadena, que no resuelve `shared-types`).
- `apps/web/package.json`: añade `node .test-dist/lib/inventory-access.test.js` a la cadena `test`, después de `node .test-dist/lib/branch-selection.test.js`.

## Hecho cuando

- Un rol de lectura ve proveedores, órdenes y detalle; no ve «Nuevo proveedor», «Nueva orden» ni «Recibir».
- Un `owner/admin/manager` no cambia de comportamiento.
- El helper está probado y las siete puertas de abajo pasan (`E2E` y Playwright los corre el orquestador, tú solo el typecheck de E2E):

```
pnpm --filter @super-restaurant/web run test
pnpm --filter @super-restaurant/web run lint
pnpm --filter @super-restaurant/web run typecheck
pnpm --filter @super-restaurant/web run e2e:typecheck
```

Si `pnpm` no resuelve en tu worktree por falta de `node_modules`, dilo con el error literal y entrega el diff igualmente; el orquestador corre las puertas en el repo principal. Pega siempre la salida real en el informe.

## Reglas

- Sin `alert/confirm/prompt`, sin UUIDs visibles, copy en español.
- No cambies contratos ni API. No toques `actions.ts`.
- Mantén el estilo del archivo (componentes de función, `readonly` props, `uiButton`, `uiChip`).

## Informe

Escríbelo en `C:\Users\Emmanuel G\Documents\ChatGPT\superRestaurant\.agents\reports\o5-compras-ui-read.md` (ruta absoluta), máximo 15 líneas: archivos tocados, cómo quedó separado lectura/escritura, verificación con bloque de salida real y cualquier desviación.
