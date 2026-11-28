# Brief rev-ola8-api (nivel B, revisor: codex, SOLO LECTURA)

No edites ningún archivo de producto. No commit, no push, no PR, no Supabase.

Revisa **dos** diffs ya abiertos como PR sobre `main` (base `0f0f826d` o el `main` actual):

1. `git diff 0f0f826d...harness/o7-p3-items-42501` — PR #169, escritor dsh.
2. `git diff 0f0f826d...harness/fix-csv-ticket-null` — PR #170, escritor dsh.

Puedes leer cualquier archivo y ejecutar pruebas en la carpeta principal (tiene `node_modules`). No modifiques nada.

## Qué buscas (en este orden)

**P1 (bloquea el merge):**
- el `42501` del motor (`permission denied for ...`) sigue llegando al cliente como 403 en alguna ruta de `items.service.ts`;
- el caso de negocio (`INVENTORY_ACTOR_FORBIDDEN`) deja de ser 403, o un `42501` con mensaje parecido (`includes`/`startsWith`/regex) se clasifica mal;
- `averageTicket()` sigue escribiendo `ticket=null` para algún valor real del contrato, o el CSV diario cambia de columnas/orden;
- alguna prueba nueva es vacua (no ejecuta el camino que dice).

**P2/P3 (a deuda, no bloquean):** duplicación respecto a otros servicios de inventario, nombres, comentarios obsoletos, casos sin cubrir (p. ej. `averageMinor: undefined` explícito).

## Verificación mínima (ejecútala)

```powershell
git checkout 248b0bf7 -- apps/api/src/inventory/items.service.ts apps/api/src/inventory/items.test.ts
git checkout 0b528760 -- apps/api/src/reports/export/csv.ts apps/api/src/reports/export/csv.test.ts
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json
node apps/api/.test-dist/inventory/items.test.js
node apps/api/.test-dist/reports/export/csv.test.js
git reset HEAD -- apps/api/src/inventory/items.service.ts apps/api/src/inventory/items.test.ts apps/api/src/reports/export/csv.ts apps/api/src/reports/export/csv.test.ts
git checkout -- apps/api/src/inventory/items.service.ts apps/api/src/inventory/items.test.ts apps/api/src/reports/export/csv.ts apps/api/src/reports/export/csv.test.ts
```

Si los hashes no existen, usa la rama (`git checkout harness/o7-p3-items-42501 -- ...`) y dilo. **Deja el árbol como lo encontraste** (los dos `git reset`/`checkout` finales son obligatorios).

## Salida

Informe en `.agents/reports/rev-ola8-api.md`, **máximo 15 líneas**:

```
VEREDICTO: APROBAR | APROBAR CON CAMBIOS | RECHAZAR
P1: <lista o "ninguno">
P2/P3: <lista o "ninguno">
EVIDENCIA: <bloque ``` con los comandos y su salida real>
```
