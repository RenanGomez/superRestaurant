# segments-money-visible-r2 — P2 de privacidad: viewer/auditor no reciben importes

Nivel: **A** (contrato de `shared-types` que consumen dos apps + respuesta de dinero por rol).
Motivo: hoy `GET /customers/segments` devuelve `spentMinor`/`averageMinor` a `viewer` y `auditor`, que no
tienen permiso de importes. El dashboard ya resuelve esto con `moneyVisible`.

## Objetivo
`CustomerSegmentsV1` gana `moneyVisible` y, cuando es `false`, los importes viajan como `null`. El API decide
por los roles del actor autorizado (`reports.read` ya está concedido; los importes son solo de
`owner|admin|manager|supervisor`). **Sin migración nueva**: la función SQL sigue devolviendo los importes y el
API los redacta antes de responder. No toques `supabase/`.

## Archivos editables
- `packages/shared-types/src/customer-segments.ts`
- `packages/shared-types/src/customer-segments.runtime.test.ts`
- `apps/api/src/customer-segments.ts`
- `apps/api/src/customer-segments.test.ts`
- `apps/web/src/lib/customer-segments.ts`
- `apps/web/src/app/app/customers/customer-segments-panel.tsx`
- `apps/web/src/lib/customer-segments.test.ts` (si existe; si no, créalo y añádelo al script `test` de `apps/web/package.json`)

## Contrato (exacto)
1. `CUSTOMER_SEGMENTS_MONEY_ROLES = Object.freeze(["owner","admin","manager","supervisor"] as const)` y
   `rolesSeeCustomerSegmentMoney(roles: unknown): boolean` (devuelve `false` ante entrada hostil).
2. `CustomerSegmentsV1.moneyVisible?: boolean` — **opcional** para no romper productores viejos; el parser lo
   normaliza siempre a booleano en su salida.
3. `CustomerSegmentItemV1.spentMinor: number | null`.
4. `ParseCustomerSegmentsOptionsV1.moneyVisible?: boolean` — expectativa del llamador; si viene y no coincide con
   el registro, el parser devuelve `undefined`.
5. Reglas del parser:
   - registro sin `moneyVisible` ⇒ se interpreta `true` (compatibilidad); si existe debe ser booleano.
   - `moneyVisible: true` ⇒ `spentMinor` entero ≥0 y se mantiene la coherencia half-up de `averageMinor`.
   - `moneyVisible: false` ⇒ `spentMinor === null` y `averageMinor === null` en **todos** los ítems; se omiten
     las comprobaciones aritméticas. El resto de invariantes por segmento no cambia (`new`: 1 pedido y canal;
     `recurring`: ≥2 y canal; `inactive`: 0 pedidos, canal `null`).
   - un ítem con importes cuando `moneyVisible` es `false` (o al revés) ⇒ `undefined`.

## API (`apps/api/src/customer-segments.ts`)
`moneyVisible = rolesSeeCustomerSegmentMoney(authorized.roles)`. Si es `false`, redacta el JSON crudo (copia
superficial de las claves propias, `items` mapeados con `spentMinor: null` y `averageMinor: null`,
`phone` intacto) y parsea con `{ moneyVisible: false }`. Si el crudo no tiene la forma esperada, deja que el
parser falle y responde 503 (`unavailable`), como hoy. La respuesta HTTP debe incluir `moneyVisible` siempre.

## Pruebas obligatorias
- shared-types: sin `moneyVisible` parsea (compat); `moneyVisible:false` con importes ⇒ rechaza; `true` con
  `null` ⇒ rechaza; helper de roles (viewer/auditor `false`, manager `true`, entrada hostil `false`).
- API unitarias: `manager` conserva importes; `viewer` y `auditor` reciben `moneyVisible:false` e importes
  `null`; el payload que se manda al puerto SQL **no** cambia (mismos parámetros que hoy).
- API HTTP real (`Test.createTestingModule({ imports: [AppModule] })`, el caso que ya existe): con roles
  `["viewer"]` el cuerpo no contiene ningún número en `spentMinor`/`averageMinor`; con `["owner"]` sí.
- web: `buildSegmentsView` pinta «—» cuando `spentMinor` es `null` y una nota accesible cuando
  `page.moneyVisible === false`.

## Invariantes
- dinero en enteros de unidad menor + ISO; nunca float;
- el cliente nunca calcula importes ni decide permisos;
- el contrato sigue siendo aditivo: un cliente viejo que no conoce `moneyVisible` sigue parseando;
- nada de `alert/confirm/prompt`; targets ≥44 px; sin cambios de layout que rompan 390×844.

## Fuera de alcance
Migraciones, SQL, `supabase/`, `customers/page.tsx` (lo cambia `web-rbac-from-matrix`), refactors del panel.

## Verificación (pegar salida real)
```
pnpm --filter @super-restaurant/shared-types build
pnpm --filter @super-restaurant/shared-types test
pnpm --filter @super-restaurant/shared-types typecheck
pnpm --filter @super-restaurant/shared-types lint
pnpm --filter @super-restaurant/api test
pnpm --filter @super-restaurant/api typecheck
pnpm --filter @super-restaurant/api lint
pnpm --filter @super-restaurant/web test
pnpm --filter @super-restaurant/web typecheck
pnpm --filter @super-restaurant/web lint
```
Si una puerta falla por algo ajeno al diff, dilo y no la "arregles" fuera de alcance.

## Formato de salida
Plantilla de `.agents/reports/<id>.md` (máx. 15 líneas): VEREDICTO/cambios, archivos, salida literal de cada
comando, riesgos. No pegues diffs.

Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación, errores,
seguridad ni tests.
