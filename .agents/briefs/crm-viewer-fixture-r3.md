# crm-viewer-fixture-r3 — cuenta de solo lectura local y spec parametrizada

Nivel: **C** (pruebas E2E + fixtures locales; sin producto).
Motivo: el pase visual solo tiene sesión `manager`. Falta la variante viewer/auditor para `dash-visual-viewer`
y `o5-compras-ui-read`. **Prohibido crear cuentas en el Supabase remoto de dev**; solo se siembra en la base
local desechable que ya usan las pruebas HTTP.

## Objetivo
1. El arnés HTTP local siembra también un `auditor` (hoy solo hay `viewer`).
2. `dashboard.spec.ts` se parametriza por `moneyVisible` y gana una variante de solo lectura que se salta si no
   existe la sesión guardada de un rol de lectura.
3. Documentar cómo generar esa sesión en local, sin credenciales en Git.

## Archivos editables
- `apps/api/src/operations/http-test-fixtures.ts`
- `apps/web/e2e/visual/dashboard.spec.ts`
- `docs/runbooks/guia-de-pruebas-operador.md` (sección nueva al final: «Cuenta de solo lectura local»)

## Cambios
### Fixtures
- Añade `auditor: { restaurant: "A", role: "auditor" }` a `HTTP_TEST_ACTORS` (mismo patrón que `viewer`).
  No toques usuarios existentes ni el orden.

### Spec
- Constante `moneyVisible` leída de `process.env.E2E_MONEY_VISIBLE` (por defecto `"true"`), validada con
  `=== "true" || === "false"`; si trae otro valor, `test.skip`.
- En el caso «inicio /app»: con `moneyVisible=false` la lista esperada es
  `["Ventas","Tickets","Ticket promedio","Propinas","Cancelaciones"]` (sin «Caja esperada») y **cada** tarjeta
  de importe debe mostrar «Importe oculto para tu rol»; con `true` se mantienen las seis de hoy.
- Variante nueva dentro del mismo archivo, gated por `process.env.E2E_READONLY_AUTH` (ruta absoluta a un
  `storageState` de Playwright): `test.use({ storageState: process.env.E2E_READONLY_AUTH })` en un
  `test.describe` propio, recorre `/app`, `/app/reports/dashboard` y `/app/inventario` (pestaña Compras) y
  falla si aparece cualquier texto con formato de importe (`/\$\s?\d/u`) o si hay `alert` de consola. Si la
  variable no existe, el bloque se salta con un mensaje que explique cómo generarla.
- No dupliques toda la spec: extrae un helper local para el bloque de «Hoy» y reúsalo en ambas variantes.

### Runbook
Explica en 6–10 líneas: crear el usuario local con `supabase` sembrado por el arnés, iniciar sesión una vez en
navegador y guardar `storageState` con `node e2e/save-auth.ts` apuntando a ese perfil; exportar
`E2E_READONLY_AUTH=<ruta>` y correr `E2E_VISUAL=1 pnpm --filter @super-restaurant/web e2e`. Sin contraseñas ni
tokens escritos.

## Criterios de aceptación
- [ ] `pnpm --filter @super-restaurant/api typecheck` y `lint` en 0.
- [ ] `pnpm --filter @super-restaurant/web e2e:typecheck` en 0.
- [ ] `pnpm --filter @super-restaurant/web lint` en 0.
- [ ] La spec actual (sin variables de entorno nuevas) sigue pasando el typecheck y su comportamiento por
      defecto es idéntico al de hoy (`moneyVisible=true`).

## Fuera de alcance
Crear cuentas remotas, tocar producto (`apps/web/src`), cambiar la matriz RBAC.

## Verificación (pegar salida real)
```
pnpm --filter @super-restaurant/api typecheck
pnpm --filter @super-restaurant/api lint
pnpm --filter @super-restaurant/web e2e:typecheck
pnpm --filter @super-restaurant/web lint
```
No levantes servidores ni corras Playwright: la corrida real la hace el orquestador.

## Formato de salida
Plantilla de `.agents/reports/<id>.md` (máx. 15 líneas). No pegues diffs.

Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación, errores,
seguridad ni tests.
