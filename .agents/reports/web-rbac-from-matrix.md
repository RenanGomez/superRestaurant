I am waiting for the `web test` and `web build` verification commands to finish.
# web-rbac-from-matrix — hecha
Cambios: Verificado en HEAD (`56af0f93`, commit `4621fcb8`): [page.tsx](file:///C:/Users/Emmanuel%20G/Documents/ChatGPT/superRestaurant/apps/web/src/app/app/customers/page.tsx) ya usa `rolesGrantPermission(membership.roles, "customers.update")` y `rolesGrantPermission(membership.roles, "reports.read")`, sin listas literales de roles (`git grep` = 0 coincidencias) ni rama `else if` duplicada ni `alert/confirm/prompt`. No se requirieron ediciones adicionales.
Archivos: Ninguno modificado (ya integrado en [page.tsx](file:///C:/Users/Emmanuel%20G/Documents/ChatGPT/superRestaurant/apps/web/src/app/app/customers/page.tsx)).
Verificación:
- `pnpm --filter @super-restaurant/web typecheck` → pasa (`tsc --noEmit`, exit 0)
- `pnpm --filter @super-restaurant/web lint` → pasa (`eslint --max-warnings=0`, exit 0)
- `pnpm --filter @super-restaurant/web test` → pasa (exit 0)
- `pnpm --filter @super-restaurant/web build` → pasa (`next build`, exit 0)
Riesgos/pendientes: Ninguno (verificación en navegador queda al orquestador).
Notas: Barrido (`git grep -nE '"(owner|admin|manager|supervisor)"' -- apps/web/src`, excluyendo tests y `system-admin/restaurants/actions.ts` que envía rol de onboarding): siguen con listas de roles `app/app/actions.ts`, `app/app/layout.tsx`, `app/app/page.tsx`, `app/app/caja/caja-shared.tsx`, `app/app/capture/page.tsx`, `app/app/customers/segments-action.ts`, `app/app/deliveries/{actions,page}.tsx`, `app/app/delivery-zones/{actions,page}.tsx`, `app/app/inventario/actions.ts`, `app/app/menu/page.tsx`, `app/app/orders/page.tsx`, `app/app/reports/dashboard/page.tsx`, `app/app/tables/page.tsx` y `lib/sync-ui.ts`.