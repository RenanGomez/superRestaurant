# Brief o7-p2-sync-proxy-scope (nivel B, escritor: gemini)

Trabajas en un worktree (rama `harness/o7-p2-sync-proxy-scope`). **No hagas commit ni push.** No Supabase, ni migraciones, ni Playwright.

Aplica Ponytail (AGENTS.md de DietrichGebert/ponytail): el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.

Si `pnpm` no resuelve en tu worktree por falta de `node_modules`, dilo y entrega el diff; el orquestador corre las puertas.

## Objetivo (deuda P2 registrada en `docs/agentic/debt.md`)

El proxy de sync valida `body.scope` contra la cookie de sesión, pero **no mira el `restaurantId`/`branchId` de cada evento** del lote. Un cliente manipulado puede empujar eventos con el scope declarado del restaurante A y eventos con ids de B dentro del mismo `push`; hoy solo lo frena el API. El proxy debe rechazarlos en el borde, con prueba.

## Archivos (solo estos)

1. `apps/web/src/app/api/sync/sync-proxy.ts`
2. `apps/web/src/app/api/sync/sync-proxy.test.ts`

**No toques `apps/web/package.json`**: el test ya está en la cadena y en el `tsc` extra del script `test`.

## Estado actual (fragmento exacto, `sync-proxy.ts:72-91`)

```ts
  const bodyScope = typeof body === "object" && body !== null
    ? parseSyncScopeV1((body as { readonly scope?: unknown }).scope)
    : undefined;
  if (bodyScope === undefined) return reject(400);

  const cookieScope = await deps.getCookieScope();
  if (
    cookieScope === undefined
    || cookieScope.restaurantId !== bodyScope.restaurantId
    || cookieScope.branchId !== bodyScope.branchId
  ) {
    return reject(403);
  }

  const session = await deps.getSession();
  if (session === null) return reject(401);

  if (!(await deps.authorize(session.accessToken, bodyScope))) return reject(403);

  return deps.forward({ action, accessToken: session.accessToken, body: bodyText });
```

El envelope (`packages/shared-types/src/sync.ts:188`, `SyncEnvelopeV1`) **siempre** trae `restaurantId: RestaurantId` y `branchId: BranchId`. `SyncPushRequestV1` es `{ protocolVersion, deviceId, scope, events: readonly SyncEnvelopeV1[] }`. Solo `push` lleva `events`.

## Cambio exacto

Entre la comprobación del scope del cuerpo y `getSession()` (después de saber `cookieScope !== undefined`), valida **cada evento** de un `push`:

- Si `action === "push"`:
  - `events` debe existir y ser un array → si no, `400` (cuerpo mal formado, mismo criterio que el scope).
  - Cada elemento debe ser un objeto con `restaurantId` y `branchId` **strings** iguales a `cookieScope.restaurantId` y `cookieScope.branchId`; si alguno difiere → `403` sin llamar a `forward`.
  - Un elemento que no sea objeto, o con ids ausentes o no-string → `403` (falla cerrado; un envelope mal formado no se reenvía).
- Si `action` es `pull`, `snapshot` o `devices`: nada cambia (no hay `events`).
- El orden de rechazos no cambia respecto de los ya documentados en el comentario de cabecera del archivo; **añade el nuevo paso a esa lista numerada** (entre «body scope distinto de la cookie» y «no hay sesión»).

Sin dependencias nuevas, sin `any`, sin `JSON.parse` extra: usa el `body` ya parseado. No reenvíes `bodyText` distinto: se sigue reenviando el texto original.

## Hecho cuando (`sync-proxy.test.ts`)

Añade casos con `node:test` + `assert/strict` reutilizando `request()`, `deps()` y los scopes `scopeA`/`scopeB` que ya existen en el archivo:

1. `push` con dos eventos del `branchId` de la cookie → `200` y `forward` llamado **una** vez.
2. `push` con un evento de `scopeB` (misma cookie `scopeA`) → `403` y `forward` **no** llamado.
3. `push` con el segundo de dos eventos de otra rama → `403` (no basta con mirar el primero).
4. `push` con `events` no-array (`{ scope: scopeA, events: "x" }`) → `400`.
5. `push` con un evento que no es objeto (`[null]`, `["x"]`) → `403`.
6. `pull`/`snapshot` con el cuerpo actual (sin `events`) siguen devolviendo lo que devolvían (no rompas los casos existentes).

Comandos (si tu worktree tiene `node_modules`):

```
pnpm --filter @super-restaurant/web run test
pnpm --filter @super-restaurant/web run typecheck
pnpm --filter @super-restaurant/web run lint
```

Si no resuelve, dilo y entrega el diff con el comando preparado.

## Reglas

- No commit, no push, no PR, no Supabase.
- No toques `route.ts` ni otros proxies.
- Sin `alert/confirm/prompt`.
- Informe en `.agents/reports/o7-p2-sync-proxy-scope.md`, **máximo 15 líneas**, con el bloque ``` de comandos y salida real (o `NO VERIFICADO` con motivo).
