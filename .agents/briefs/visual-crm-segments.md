# Brief visual-crm-segments

## Objetivo
Ampliar el pase visual de clientes para que verifique **con datos reales del stack local**: tabla de segmentos con
filas y «Cargar más», ficha con resumen por segmento, el estado «no se pudo determinar» del resumen y la variante
de solo lectura (auditor) sin importes. Es nivel C. No toques producto: solo el spec.

Tiempo estimado: 30 min.

## Alcance
- Editar SOLO `apps/web/e2e/visual/customers-segments.spec.ts` (y, si hace falta, `apps/web/e2e/visual/dashboard.spec.ts`
  únicamente para que el bloque de solo lectura use el mismo stack; no cambies sus aserciones).
- Prohibido: `apps/web/src/**`, `apps/api/**`, migraciones, `git commit`/`push`, `pnpm install`.
- Datos de entrada: `.harness/state/tmp/local-stack/seed.json` (lo produce `tools/agentic/local-stack/seed-segments.mjs`):
  `{ restaurantId, branchId, registerSessionId, named: { nuevo, recurrente, inactivo, pagina2, sinPedidos },
  fillers, counts }`, donde cada `named.*` es directamente el uuid del cliente (sus nombres son fijos: «Cliente Nuevo E2E», «Cliente Recurrente E2E», «Cliente Inactivo E2E», «Cliente Página 2 E2E», «Cliente Sin Pedidos E2E»). Si el archivo no existe, el test
  se **salta** con un mensaje que diga cómo sembrar (`node tools/agentic/local-stack/seed-segments.mjs`).
- Capturas: `docs/agentic/visual-2026-12-01/` (cambia `CAPTURE_DIR`).

## Qué debe comprobar (sesión `manager`, proyectos desktop y mobile)
1. `/app/customers`: la tabla de segmentos tiene filas; existe «Cargar más»; al pulsarlo entran más filas (sin
   duplicados de `customerId`).
2. Filtro por segmento en servidor: «Nuevos» muestra a `named.nuevo.displayName`, «Inactivos» a
   `named.inactivo.displayName`.
3. Ficha (`/app/customers?customerId=<uuid>`): `#customer-segment-summary-title` con «Resumen del periodo».
   - `nuevo` y `recurrente`: segmento «Nuevo»/«Recurrente», pedidos y gasto visibles (con `$`).
   - `inactivo`: segmento «Inactivo» y última compra visible (su gasto del periodo puede ser `—`).
   - `pagina2`: el resumen **sí** aparece con segmento y pedidos (regresión del arreglo de paginación: el cliente
     está más allá de la primera página de 200).
   - `sinPedidos`: se ve «No se pudo determinar el resumen del periodo.» y «Reintentar», y **no** se ve
     «Sin actividad segmentable en el periodo.».
4. Capturas por viewport (`customers-segments-<project>.png`, `customer-summary-<caso>-<project>.png`).
5. Consola y red limpias con los helpers existentes (`trackVisualUi`, `assertVisualUi`, `assertNoMoneyText` si
   aplica).

## Variante de solo lectura (auditor)
- `test.describe` con `test.use({ storageState: process.env.E2E_READONLY_AUTH })` y `test.skip` si falta (mensaje
  que apunte a `tools/agentic/local-stack/README.md`).
- `/app/customers`: aviso «Tu rol no permite consultar los importes de gasto por cliente.», la tabla no muestra
  ningún `$`, y en la ficha de `named.nuevo` la fila «Gasto» es `—` y se ve «Importes ocultos para tu rol.».
- Sin errores de consola ni diálogos nativos.

## Hecho cuando
- `pnpm --filter @super-restaurant/web e2e:typecheck` en 0 (en el árbol principal o donde puedas; si no puedes,
  dilo).
- El spec no inventa ids ni datos: todo sale de `seed.json`; si falta, se salta.
- En el result: qué añadiste, qué no pudiste ejecutar y por qué.

## Notas
- El stack local ya está levantado en `localhost:8082` (API `:3000`) en el árbol principal cuando el orquestador
  lo pida; no lo levantes tú ni instales nada.
- No uses `alert/confirm/prompt`. Targets táctiles ≥44 px ya existen; no cambies estilos.

## Ponytail
Aplica Ponytail: el cambio más pequeño correcto, reutiliza los helpers existentes, sin recortar validación.
