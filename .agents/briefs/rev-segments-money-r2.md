# rev-segments-money-r2 — revisión cruzada de `segments-money-visible` (nivel A)

Revisión **solo lectura**. No edites archivos. Escribe el informe en `.agents/reports/rev-segments-money.md`.

Diff: bb09f480..harness/segments-money-visible-r3

## Qué revisar
Contrato `CustomerSegmentsV1` con `moneyVisible` opcional, parser `parseCustomerSegmentsV1` de
`packages/shared-types/src/customer-segments.ts`, redacción por rol en `apps/api/src/customer-segments.ts`,
nota de la web y pruebas de los tres paquetes.

## Preguntas concretas
1. ¿Puede un `viewer`/`auditor` recibir algún importe por esta ruta? Busca fugas: `averageMinor`, `spentMinor`,
   `totalsBySegment`, ordenación por gasto, teléfono.
2. ¿El parser acepta un productor viejo sin `moneyVisible` y sigue rechazando un ítem incoherente (importe
   presente con `moneyVisible:false` y `null` con `true`)?
3. ¿La doble validación del servicio (cruda y redactada) deja pasar un objeto que el contrato prohíbe?
4. ¿Se cumple la invariante `inactive` (0 pedidos, canal nulo) en ambos modos?
5. ¿Algo cambia el payload que va a `app_private.list_customer_segments`?
6. Dinero en enteros menores + ISO, sin aritmética en el cliente.

## Formato
`VEREDICTO: APROBAR | CORREGIR` y hallazgos **P1/P2/P3** con archivo:línea y por qué. Si no hay P1, dilo.
Máximo 15 líneas. Evidencia con `git show <rama>:<archivo>` o lectura directa; no inventes.

Aplica Ponytail: bugs, seguridad, carga real, tests, qué sobra.
