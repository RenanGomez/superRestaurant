# crm-profile-summary — el resumen del periodo, dentro de la ficha del cliente

Nivel: **C** (solo `apps/web`). P2 de la revisión cruzada de la Ola 9.
Motivo: la sección de segmentos vive bajo el directorio (página) y no en el detalle del cliente seleccionado.

## Objetivo
Al seleccionar un cliente en `/app/customers`, su ficha muestra su segmento, pedidos del periodo, gasto y
última compra **del cliente seleccionado**, con carga, vacío y error explícitos. Sin `alert/confirm/prompt`,
targets ≥44 px, sin refactor general del editor.

## Archivos editables
- `apps/web/src/app/app/customers/customer-editor.tsx`
- `apps/web/src/app/app/customers/page.tsx` (solo para pasar `timeZone` al editor y `segmentsRange`)
- `apps/web/src/app/app/customers/customer-segment-summary.tsx` (nuevo)
- `apps/web/src/lib/customer-segments.ts` (si hace falta un helper puro de búsqueda por id, con su prueba)
- `apps/web/src/lib/customer-segments.test.ts`

## Diseño mínimo
1. `page.tsx` pasa al editor `timeZone: string` (ya lo resuelve para el panel) y nada más.
2. Nuevo `customer-segment-summary.tsx` (client): recibe `customerId`, `scope`, `from`, `to` y `timeZone`.
   Al montar (y al cambiar `customerId`) llama a la server action que ya existe, `loadCustomerSegmentsAction`,
   con `limit: CUSTOMER_SEGMENTS_LIMIT_MAX` y el rango de 366 días que calcule el editor con `lastDaysRange`.
   Busca el ítem con ese `customerId` y pinta: segmento, pedidos, gasto (o «—» si `moneyVisible === false`) y
   última compra. Si no aparece: «Sin actividad segmentable en el periodo» (estado vacío, no error). Si la
   acción falla: `role="alert"` con reintento.
3. El editor lo renderiza dentro del bloque de detalle, junto a `CustomerHistory` (misma rejilla, sin mover
   nada más). `key` por `customerId` para no mezclar estados.
4. Reutiliza `SEGMENT_LABELS` y `formatMinorUnits`; **no** dupliques formato ni sumes importes en el cliente.

## Criterios de aceptación
- [ ] Con un cliente seleccionado, el resumen aparece en la ficha y cambia al cambiar de cliente.
- [ ] `moneyVisible === false` ⇒ gasto «—» y nota «Importes ocultos para tu rol».
- [ ] Estados de carga (`aria-live`), vacío y error (con reintento) visibles.
- [ ] Ningún botón nuevo; si hay uno, `min-h-11`.
- [ ] Sin `alert`, `confirm` ni `prompt`.

## Fuera de alcance
El panel de segmentos del directorio (se queda como está), `apps/api`, SQL, el historial de pedidos.

## Verificación (pegar salida real)
```
pnpm --filter @super-restaurant/web typecheck
pnpm --filter @super-restaurant/web lint
pnpm --filter @super-restaurant/web test
pnpm --filter @super-restaurant/web build
```
No levantes servidores; el pase visual lo hace el orquestador.

## Formato de salida
Plantilla de `.agents/reports/<id>.md` (máx. 15 líneas). No pegues diffs.

Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación, errores,
seguridad ni tests.
