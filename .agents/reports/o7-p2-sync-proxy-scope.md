# Informe o7-p2-sync-proxy-scope

- **Estado:** listo para revisión (rama `harness/o7-p2-sync-proxy-scope`, sin commit ni push).
- **Archivos modificados:**
  - [sync-proxy.ts](file:///C:/Users/Emmanuel%20G/Documents/ChatGPT/superRestaurant/.harness/worktrees/o7-p2-sync-proxy-scope/apps/web/src/app/api/sync/sync-proxy.ts): valida en `action === "push"` (entre la comprobación de `cookieScope` y `getSession()`, sin `any` ni `JSON.parse` extra) que `events` sea array (`400`) y que cada elemento sea un objeto con `restaurantId` y `branchId` strings iguales a `cookieScope` (`403` fail-closed), manteniendo `bodyText` intacto al reenviar y actualizando la lista numerada de rechazos.
  - [sync-proxy.test.ts](file:///C:/Users/Emmanuel%20G/Documents/ChatGPT/superRestaurant/.harness/worktrees/o7-p2-sync-proxy-scope/apps/web/src/app/api/sync/sync-proxy.test.ts): agrega los 6 casos requeridos (2 eventos de `scopeA` → `200`, evento de `scopeB` → `403`, 2.º evento de otra rama → `403`, `events` no-array → `400`, eventos `[null]`/`["x"]` → `403`, `snapshot` sin `events` → `200`) y actualiza los tests existentes de `401` y `403` de `authorize` en `push` para enviar `events: []`.
- **Informe guardado:** [o7-p2-sync-proxy-scope.md](file:///C:/Users/Emmanuel%20G/Documents/ChatGPT/superRestaurant/.harness/worktrees/o7-p2-sync-proxy-scope/.agents/reports/o7-p2-sync-proxy-scope.md) (12 líneas).

```text
pnpm --filter "@super-restaurant/web^..." run build  # exit 0 (config, shared-types, sync-engine)
pnpm --filter @super-restaurant/web run test         # exit 0 (sync-proxy.test.js: 15/15 pass, 0 fail)
pnpm --filter @super-restaurant/web run typecheck    # exit 0 (tsc --noEmit --project tsconfig.json)
pnpm --filter @super-restaurant/web run lint         # exit 0 (eslint --max-warnings=0 src)
```