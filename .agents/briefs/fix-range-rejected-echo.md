# Brief fix-range-rejected-echo (nivel B, escritor: dsh)

Trabajas en el worktree existente `.harness/worktrees/rep-range-endpoint` (rama `harness/rep-range-endpoint`, ya con commit). **No hagas commit ni push**: deja el cambio en el árbol e indícalo en el informe; el orquestador commitea.

Aplica Ponytail: el cambio más pequeño correcto, sin recortar validación/errores/tests.

## Hallazgo P1 de la revisión (corregir)

`apps/api/src/reports.controller.ts`, helper `rangeRejected(from, to)`: cuando la petición **no trae** `from` o `to`, el valor llega `undefined` y `JSON.stringify` **omite la clave**, así que el 400 no cumple el contrato `{ from, to, maxDays: 31 }` de `docs/plans/plan-2026-11-29-ola8-rango-y-formatos.md` §2.1/§2.2.

## Cambio exacto

1. En `rangeRejected`, normaliza a `null` cuando falte:

```ts
function rangeRejected(from: unknown, to: unknown): BadRequestException {
  return new BadRequestException({
    code: "REPORT_RANGE_REJECTED",
    from: from ?? null,
    to: to ?? null,
    maxDays: BRANCH_RANGE_SUMMARY_MAX_DAYS,
  });
}
```

Nada más del helper cambia (no toques `rawRangeField` ni el orden de claves).

2. En `apps/api/src/reports.range.test.ts`, añade al test de rechazo el caso **sin `from`** (y, si el estilo lo permite, sin `to`):

- `controller.rangeSummary(request, { schemaVersion: 1, scope, to: "2026-10-09" })` → 400 con
  `{ code: "REPORT_RANGE_REJECTED", from: null, to: "2026-10-09", maxDays: 31 }` y el servicio no se llama;
- mismo caso por `GET` (query sin `from`) → el mismo cuerpo con `from: null`.

Los casos existentes (from/to presentes) deben seguir verdes con sus valores tal cual.

## Hecho cuando

```powershell
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json
node apps/api/.test-dist/reports.range.test.js
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
```

Si `pnpm` no resuelve en el worktree, dilo, entrega el diff y el orquestador corre las puertas.

## Reglas

- No commit, no push, no PR, no Supabase.
- Solo esos dos archivos.
- Informe en `.agents/reports/fix-range-rejected-echo.md` (dentro del worktree), **máximo 10 líneas**, con bloque ``` y salida real o `NO VERIFICADO`.
