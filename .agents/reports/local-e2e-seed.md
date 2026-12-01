I have enough context. Key finding to verify: the `app.orders` insert needs `timeZone` in the aggregate because of the `orders_restaurant_time_zone` trigger. Let me check one more trigger detail before writing.
Now I'll create the script.
## Estado
done — script creado; `node --check` OK.

## Qué hice
- `seed-segments.mjs`: 5 clientes nombrados + `--fillers` (1002) en una transacción superusuario; caja real vía POST `/cash-registers/open` (token manager) para el `registerSessionId`; `counts` con la lógica del lector y la tz del restaurante.
- Añadí `'timeZone'` al aggregate de `app.orders`: el trigger `orders_restaurant_time_zone` (migración `20260906000200`) exige `aggregate->>'timeZone'` = `app.restaurants.time_zone`; el brief lo omitía.

## Archivos tocados
- `tools/agentic/local-stack/seed-segments.mjs` — nuevo.

## Verificación
```powershell
> node --check "tools\agentic\local-stack\seed-segments.mjs"; if ($?) { "node --check: OK" }
node --check: OK
```

## Riesgos / dudas
- NO VERIFICADO en vivo: sin `node_modules`/red no ejecuté contra Postgres; SQL validado leyendo esquema/triggers, no en runtime. `pg` debe resolver desde la raíz (pnpm). Duda: con 1002 rellenos «ahora», «Página 2» (30 min) cae ~fila 1005; respeté los timestamps literales del brief.

## Notas propuestas — seed directo de `orders` exige `aggregate.timeZone` = `restaurants.time_zone`.