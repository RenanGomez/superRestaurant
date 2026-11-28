# Brief fix-report-export-endpoint-types (nivel B, escritor: codex)

Corriges un fallo de compilación de tu propio trabajo. Trabajas en el repo del orquestador (rama `feat/o7-report-export-csv`, que ya incluye tu endpoint), **no** en un worktree. **No hagas commit.** Alcance cerrado a un archivo.

## Fallo real (salida del gate, `tsc` sobre `apps/api/tsconfig.test.build.json`)

```
src/reports.export.test.ts(15,21): error TS2322: Type '{ restaurantId: string; branchId: string; }' is not assignable to type 'BranchScope'.
  Types of property 'branchId' are incompatible.
    Type 'string' is not assignable to type 'BranchId'.
      Type 'string' is not assignable to type '{ readonly [branchIdBrand]: "BranchId"; }'.
```

`BranchScope` usa ids branded: un literal de plantilla/UUID `string` no se asigna. Tu corrida no pudo compilar (sin `node_modules`), así que el error llegó al gate del orquestador.

## Archivo (solo este)

`apps/api/src/reports.export.test.ts`

## Cambio exacto

Construye el scope con el parser del contrato, como hace el resto de pruebas del repo, en vez de un literal tipado:

- `ordersPaid`/scope con `parseSyncScopeV1({ branchId, restaurantId })` de `@super-restaurant/shared-types`, o el helper que ya use `apps/api/src/reports.test.ts` para el mismo fin (léelo primero y **reutiliza** ese patrón; no inventes casts `as unknown as`).
- No cambies la lógica del controlador ni los casos de prueba, solo la construcción del scope (y lo que caiga en cascada).

## Hecho cuando

```
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json
node .test-dist/reports.export.test.js
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
```

Todo en 0 y el test del endpoint en verde. Si algo no resuelve, dilo con el comando exacto.

## Reglas

- No commit, no push, no Supabase.
- No toques `apps/api/src/reports.controller.ts` salvo que el test revele un defecto real: entonces repórtalo y explica el cambio mínimo.
- Informe en `.agents/reports/fix-report-export-endpoint-types.md`, máximo 12 líneas, con la salida real.
