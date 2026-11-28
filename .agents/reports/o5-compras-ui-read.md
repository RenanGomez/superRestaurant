# Informe o5-compras-ui-read — done
- **Archivos tocados (7):** `apps/web/src/lib/inventory-access.ts` (nuevo), `apps/web/src/lib/inventory-access.test.ts` (nuevo), `apps/web/src/app/app/inventario/page.tsx`, `apps/web/src/app/app/inventario/inventory-workspace.tsx`, `apps/web/src/app/app/inventario/purchasing-panel.tsx`, `apps/web/tsconfig.test.build.json`, `apps/web/package.json`.
- **Separación lectura/escritura:** `canReadPurchases`/`canManagePurchases` delegan en `rolesGrantPermission` (`catalog.read` vs `catalog.manage`) desde `@super-restaurant/shared-types`. `PurchasingPanel` carga y muestra proveedores, órdenes y detalle con `canRead`, y mantiene tras `canManage` «Nuevo proveedor», «Nueva orden», aviso de catálogo incompleto, editar/activar proveedor y «Recibir orden», con cabecera en 3 estados.
- **Desviación:** `.harness/runs/o5-compras-ui-read/prompt.md` llegó sin cuerpo del brief; se siguió `.agents/briefs/o5-compras-ui-read.md` (el worktree ya incluía `66f9c11d` con `rolesGrantPermission`, por lo que se compilaron dependencias con `pnpm --filter "@super-restaurant/web^..." run build` y se corrieron las 4 puertas en verde).
- **Verificación:**
```text
pnpm --filter @super-restaurant/web run test          # EXIT_TEST=0 (inventory-access.test.js: tests 4, pass 4, fail 0)
pnpm --filter @super-restaurant/web run lint          # EXIT_LINT=0 (eslint --max-warnings=0 src)
pnpm --filter @super-restaurant/web run typecheck     # EXIT_TYPECHECK=0 (tsc --noEmit --project tsconfig.json)
pnpm --filter @super-restaurant/web run e2e:typecheck # EXIT_E2E_TYPECHECK=0 (tsc --noEmit --project tsconfig.e2e.json)
```
