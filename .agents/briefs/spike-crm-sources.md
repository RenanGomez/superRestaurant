# spike-crm-sources — mapa verificado del directorio de clientes
Agente: gemini · Nivel: B · Solo lectura · Tiempo estimado: 45 min

## Objetivo
Mapa con `archivo:línea` de dónde vive cada dato por cliente, para que la SQL de segmentos, el ADR-017 y las pruebas hablen de lo mismo. No escribas código ni migraciones.

## Qué confirmar
- Tablas y columnas reales: `app.customers`, `customer_phones`, `customer_addresses`, `customer_command_events` (nombre exacto, columnas, índices útiles, si hay `restaurant_id` en cada una).
- Pedidos pagados por cliente: cómo se enlaza una orden con su cliente y con sus pagos; de dónde sale `amount_minor` sin propinas (la misma fuente del resumen diario).
- Último pedido, conteo en un periodo, gasto y canal dominante: qué columnas existen (`channel`, `fulfillment`?) y qué no.
- Teléfonos: dónde viven, cómo los expone hoy el directorio y qué permiso los protege (`customers.read`); confirmar en la matriz RBAC (`RBAC_MATRIX_V1.md` o donde viva).
- Correo y dirección: dónde viven y si hoy salen por algún endpoint.
- `customer_command_events`: qué eventos se registran y si sirven para medir altas o supresiones.
- Qué existe hoy de segmentos o preferencias (se espera: nada persistido).

## Entregable
`docs/architecture/crm-sources.md`, una página como máximo:
- Tabla dato → `archivo:línea` → forma → permiso → ¿sirve para segmentos? (sí/parcial/no).
- Definición viable de `new`, `recurring` e `inactive` con las columnas que existen (sin inventar).
- Qué falta para las preferencias derivadas (productos más pedidos y exclusiones) y para el consentimiento.
- Riesgos de tenancy y PII detectados.

## Reglas
- Solo lectura: no crees ni modifiques código, migraciones ni otros documentos.
- Cada afirmación con `archivo:línea`. Nada «de memoria».
- No decidas umbrales ni texto de consentimiento: eso es el ADR.

## Informe
`.agents/reports/spike-crm-sources.md` (máximo 15 líneas) + el documento entregable.
