# rev-rbac-fixture — revisión cruzada de los dos cambios de dsh (nivel C)

Revisión **solo lectura**. No edites archivos. Escribe el informe en `.agents/reports/rev-rbac-fixture.md`.

## Cambio 1: `harness/web-rbac-from-matrix-r2`
`apps/web/src/app/app/customers/page.tsx`. Revisa:
- que no quede ninguna lista de roles literal;
- que `rolesGrantPermission(roles, "customers.update")` y `"reports.read"` reproduzcan exactamente el
  comportamiento anterior (owner/admin/manager/supervisor/cashier/waiter operan; viewer/auditor solo leen;
  kitchen/courier no ven ni editor ni segmentos);
- que la sección de segmentos ya no se pinte dos veces y que el aviso de importes ocultos lo dé el panel.

## Cambio 2: `harness/crm-viewer-fixture-r3`
`apps/web/e2e/visual/dashboard.spec.ts`, `apps/api/src/operations/http-test-fixtures.ts` y el runbook. Revisa:
- que el caso por defecto (sin variables) se comporte **igual** que antes (seis tarjetas de «Hoy»);
- que `E2E_MONEY_VISIBLE` inválido salte el caso y no lo deje pasar en verde;
- que la variante `E2E_READONLY_AUTH` no pueda dar falso verde (ruta final, sucursal, aserciones reales) y que
  no escriba credenciales;
- que añadir `auditor` a `HTTP_TEST_ACTORS` no rompa a nadie (claves únicas, misma forma);
- que no se dupliquen aserciones que ya cubre `assertTodayBlock`.

## Evidencia
`git show harness/web-rbac-from-matrix-r2:apps/web/src/app/app/customers/page.tsx` y
`git diff bb09f480..harness/crm-viewer-fixture-r3`. Puedes correr lecturas y
`pnpm --filter @super-restaurant/web e2e:typecheck` (ya está en verde; repítelo solo si dudas).

## Formato
`VEREDICTO: APROBAR | CORREGIR` y hallazgos **P1/P2/P3** con archivo:línea. Máximo 15 líneas.

Aplica Ponytail: bugs, seguridad, carga real, tests, qué sobra.
