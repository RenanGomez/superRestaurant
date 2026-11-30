# web-rbac-from-matrix-r2 — la web decide permisos con la matriz compartida

Nivel: **C** (solo `apps/web`, página de clientes).
Motivo: `apps/web/src/app/app/customers/page.tsx:35-37` usa tres listas de roles escritas a mano. La matriz vive
en `packages/shared-types` desde la Ola 6 y debe ser la única fuente.

## Objetivo
Sustituir las listas por `rolesGrantPermission` de `@super-restaurant/shared-types` y dejar que la sección de
segmentos la gobierne el propio panel según `moneyVisible` del servidor (lo añade `segments-money-visible`,
que se integra **antes** que este cambio).

## Archivos editables
- `apps/web/src/app/app/customers/page.tsx` (único archivo)

## Cambio exacto
- `canOperate` ⇒ `rolesGrantPermission(membership.roles, "customers.update")`.
- `canReadSegments` ⇒ `rolesGrantPermission(membership.roles, "reports.read")`.
- Elimina `canViewSegmentAmounts` y `isViewerOrAuditor` y la rama `else if` que pinta «Tu rol no permite
  consultar los importes»: el `<CustomerSegmentsPanel>` ya muestra la nota cuando `moneyVisible` es `false`.
- Carga los segmentos cuando `canReadSegments` (el API sigue autorizando con `reports.read` en la sucursal).
- No cambies nada más: ni el editor, ni las acciones, ni los textos del encabezado.

## Criterios de aceptación
- [ ] Cero listas de roles literales en el archivo (`rg 'owner|admin|manager|supervisor|viewer|auditor' page.tsx`
      solo puede devolver comentarios o nada).
- [ ] `owner`/`manager` ven el panel con importes; `viewer`/`auditor` ven el panel con la nota de importes
      ocultos y **sin** la sección duplicada.
- [ ] `cashier`/`waiter` conservan el editor (`customers.update`) y no ven segmentos (`reports.read`).
- [ ] Sin `alert/confirm/prompt`.

## Barrido (solo reportar, no arreglar)
`git grep -nE '"(owner|admin|manager|supervisor)"' -- apps/web/src` y reporta en «Notas» las páginas que
sigan decidiendo permisos con listas de roles. No las toques.

## Verificación (pegar salida real)
```
pnpm --filter @super-restaurant/web typecheck
pnpm --filter @super-restaurant/web lint
pnpm --filter @super-restaurant/web test
pnpm --filter @super-restaurant/web build
```
La verificación en navegador la hace el orquestador; no levantes servidores.

## Formato de salida
Plantilla de `.agents/reports/<id>.md` (máx. 15 líneas). No pegues diffs.

Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación, errores,
seguridad ni tests.
