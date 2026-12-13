# M-24 · menu-locked-ingredients — dry-run de mapeo e invariantes (2026-12-12)

Unidad W2 (nivel A) del `PLAN_CIERRE_MVP_1.0.md`. No se modificó código de producto: la migración
`20261102000100_menu_locked_ingredients.sql`, el script de dry-run y el verificador rollback-only ya
estaban en `main`. Esta corrida produce la evidencia real del gate «Dry-run + invariantes».

## Comandos y salida

```
cd apps/api
node_modules/.bin/tsc --project tsconfig.build.json          -> exit 0
node dist/operations/run-menu-locked-ingredients-schema-verification.js --local-disposable-only
```

Salida literal (exit 0):

```json
{"stage":"menu_locked_ingredients_rollback","status":"ok","runId":"a92d5c0488a341b9884a009a98e5e923","priorMigrationsApplied":63,"baseline":{"securedTables":49,"policies":5,"securityDefinerFunctions":99},"migrated":{"securedTables":49,"policies":5,"securityDefinerFunctions":99},"postcheck":{"securedTables":49,"policies":5,"securityDefinerFunctions":99},"backfill":{"mapped":["40000000-0000-4000-8000-000000000002"],"unmapped":["40000000-0000-4000-8000-000000000003","40000000-0000-4000-8000-000000000004"],"ambiguous":["40000000-0000-4000-8000-000000000007"],"emptyProduct":["40000000-0000-4000-8000-000000000008","40000000-0000-4000-8000-000000000009"],"emptyVariant":["40000000-0000-4000-8000-000000000008","40000000-0000-4000-8000-000000000009"],"snapshotUnchanged":true}}
{"stage":"local_cleanup","status":"ok","stopped":true,"runId":"a92d5c0488a341b9884a009a98e5e923","marker":"LOCAL_MENU_LOCKED_INGREDIENTS_ONLY"}
```

El verificador crea un clúster PostgreSQL 17 desechable propio, aplica las 63 migraciones previas,
siembra filas con el esquema legado (etiqueta mapeable, no mapeable, ambigua y lista vacía), aplica
`20261102000100` y comprueba:

- `backfill`: `Cebolla` mapea a una sola opción; `Fantasma` queda sin mapear sin inventar UUID; dos
  opciones homónimas se reportan ambiguas; la lista vacía no bloquea todo el grupo cuando el grupo
  no existe en esa fila (`emptyProduct`/`emptyVariant` conservan lo sembrado);
- la suite `supabase/tests/menu_locked_ingredients_invariants.sql` corre sobre el esquema migrado;
- `snapshotUnchanged: true` (el rollback deja el catálogo idéntico);
- `postcheck == baseline` (49 tablas aseguradas, 5 políticas, 99 funciones definer), por lo que la
  migración es aditiva y reversible;
- `local_cleanup stopped:true`: no quedó ningún proceso ni base local.

## Pruebas de cliente asociadas (api)

```
node_modules/.bin/tsc --project tsconfig.test.build.json    -> exit 0
node .test-dist/menu-catalog.test.js          -> 14/14 pass
node .test-dist/menu-catalog-pizza.test.js    -> 5/5 pass
node .test-dist/captures-pizza.test.js        -> 10/10 pass
node .test-dist/fraction-halves.test.js       -> 8/8 pass
node .test-dist/menu-catalog-domain.test.js   -> 4/4 pass
```

Total 41/41 pruebas verdes. `git diff --check` limpio antes del commit.

## Alcance y límite honesto

- La migración `20261102000100` ya está aplicada en el entorno de desarrollo desde el 2026-11-05
  (`HANDOFF.md`, «apply exit 0», postcheck 49/5/100), es decir, el paso de datos reales ya ocurrió.
- El dry-run por restaurante sobre el catálogo hospedado (`dryrun:menu-locked-ingredients`) no se
  ejecuta aquí porque exige credenciales de base remota; queda como verificación opcional read-only,
  no como requisito del gate. Lo que el gate pide —regla de mapeo y invariantes de la migración— está
  cubierto por la corrida local anterior con datos sembrados y por la suite de invariantes.
