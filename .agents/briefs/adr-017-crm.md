# adr-017-crm — segmentos, preferencias y consentimiento
Agente: dsh · Nivel: D · Tiempo estimado: 30 min · Documento

## Objetivo
Escribir `docs/adr/ADR-017.md` como **decisión** (D10-1 y D10-2 ya están resueltas), con los umbrales y el
modelo de consentimiento que la SQL y las pruebas van a citar. No escribas código ni migraciones.

## Fuentes (léelas)
- `docs/architecture/crm-sources.md` (mapa verificado: las tablas reales y el enlace de pedidos).
- `docs/plans/plan-2026-11-30-ola9-ola10-dashboard-y-crm.md` §6.2 (contrato de segmentos) y §7.1 (consentimiento).
- `AGENTS.md` §13 (datos personales) y §10 (aislamiento por restaurante).
- `DECISIONS_PENDING.md` (D9-1, D10-1 y D10-2 resueltas).

## Contenido obligatorio
1. **Qué es un segmento y sus umbrales exactos**: `new` = primer pedido pagado dentro del periodo y sin previos;
   `recurring` = ≥ 3 pedidos pagados en el periodo (configurable 2–20); `inactive` = pedidos pagados en los 180
   días previos al periodo y ninguno dentro. Precedencia `new → recurring → inactive`; un cliente sin pedidos no
   aparece. Explica que el enlace real es `order_fulfillment_snapshots.customer_id` + `orders` pagadas + `payments`
   capturados, y qué clientes quedan fuera por no tener snapshot confirmado.
2. **Preferencias derivadas** (decisión D10-2): ventana 180 días, `minOrders = 5`, productos más pedidos y
   exclusiones repetidas; sin tabla nueva. Documenta la alternativa guardada y su costo en una sección corta.
3. **Consentimiento** (decisión D10-1): canales `marketing_email`, `marketing_whatsapp`, `marketing_sms`; estados
   `granted`/`revoked`; texto versionado (`text_version`, `text_hash`), actor, `device_id`, `occurred_at` del
   dispositivo y `received_at` del servidor; estado vigente = **último evento**, nunca una bandera mutable;
   idempotencia; tabla solo-insertar con trigger que impide `UPDATE`/`DELETE`.
4. **Retención y supresión** (LFPDPPP): qué se conserva de un cliente que pide supresión (historial financiero y
   de pedidos no se borra: se anonimiza la identidad), derecho de acceso/exportación y plazos **propuestos**.
5. **Lo que NO se hace**: envíos, campañas, puntos, perfilado de terceros ni decisiones automáticas con efecto legal.
6. **Preguntas abiertas** si alguna decisión no se puede cerrar sin Emmanuel (p. ej. plazo exacto de retención o
   quién captura el consentimiento en mostrador). No las inventes: márcalas.

## Formato
Estilo de los ADR existentes (`docs/adr/`): estado, contexto, decisión, consecuencias y alternativas descartadas.
Una página y media como máximo. Enlaza `crm-sources.md` con `archivo:línea` donde cites una tabla.

## Reglas
- No toques código, migraciones ni otros documentos. No commitees.
- Los umbrales que escribas son los que el plan ya fija; no los cambies.

## Informe
`.agents/reports/adr-017-crm.md`, máximo 15 líneas.
