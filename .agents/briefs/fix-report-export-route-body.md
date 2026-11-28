# Brief fix-report-export-route-body (nivel C, escritor: gemini)

Corriges un P2 de la revisión de par (codex) sobre tu propio trabajo. Trabajas en el repo del orquestador (rama `feat/o7-report-export-csv`). **No hagas commit.** Un solo archivo.

## Hallazgo (P2, codex)

`apps/web/src/app/api/reports/day-summary/export/route.ts:63`:

```ts
  return new Response(await upstream.arrayBuffer(), { headers, status: upstream.status });
```

`await upstream.arrayBuffer()` está **fuera** del `try`: si leer el cuerpo del API falla (conexión cortada a mitad, timeout del socket), la promesa rechaza y Next devuelve 500 con el detalle del servidor, en lugar del `503` vacío que el contrato exige para un fallo de transporte.

## Cambio exacto (mínimo)

Mueve la lectura del cuerpo dentro de un `try` propio y devuelve `new Response(null, { status: 503 })` si rechaza. No cambies el `fetch`, las cabeceras, el `content-disposition`, el status del API ni el `AbortSignal`. No añadas logs con el token ni con la URL del API.

## Hecho cuando

```
pnpm --filter @super-restaurant/web run typecheck
pnpm --filter @super-restaurant/web run lint
pnpm --filter @super-restaurant/web run test
pnpm --filter @super-restaurant/web run e2e:typecheck
```

Todo en 0. No hace falta prueba unitaria nueva: la ruta no tiene test aislado y el comportamiento del 503 ya está descrito en el comentario del archivo; añade una línea al comentario de cabecera solo si aporta.

## Reglas

- No commit, no push, no Supabase, no `alert/confirm/prompt`.
- No toques `report-export-button.tsx`, `lib/report-export.ts` ni la página.
- Informe en `.agents/reports/fix-report-export-route-body.md`, máximo 8 líneas, con la salida real.
