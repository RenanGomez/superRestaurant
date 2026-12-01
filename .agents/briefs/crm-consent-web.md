# Brief crm-consent-web (C)

## Objetivo
En la ficha de cliente (`/app/customers?customerId=`), mostrar el consentimiento de marketing por canal y permitir
otorgar/revocar con motivo, con historial legible, usando `GET/POST /api/v1/customers/:customerId/consents` y el
contrato `CustomerConsentStateV1`/`CustomerConsentTexts`. Tiempo: 35 min.

## Alcance
- Crear `apps/web/src/app/app/customers/customer-consent-panel.tsx`, `consents-action.ts` y
  `apps/web/src/lib/customer-consents.ts` (+ test).
- Montar el panel desde `customer-editor.tsx`; spec visual en `apps/web/e2e/visual/`.
- Prohibido: API, SQL, otras pantallas, commit/push, `pnpm install`, `alert/confirm/prompt`.

## Qué debe verse
- Tres canales con estado vigente («Sin consentimiento» si `state:null`, nunca contactable), fecha/origen del último
  evento y botón «Otorgar»/«Revocar».
- Revocar exige motivo 1..200 en el diálogo accesible existente (focus trap, Esc); otorgar no. El texto se muestra
  tal cual del catálogo y se envían `textVersion`/`textHash`.
- Historial con «Cargar más» si hay cursor; estados cargando/error con reintento/vacío/sin permiso.
- Tras guardar, el panel se refresca; sin importes ni datos inventados.

## Hecho cuando
- Helper puro probado (etiquetas, validación de motivo, «contactable» solo con `granted`).
- `typecheck`, `lint`, `test` web en 0; pase visual 1366×800 y 390×844 con el stack local, capturas en
  `docs/agentic/visual-2026-12-01/`, consola limpia; otorgar y revocar quedan en el historial.

## Ponytail
El cambio más pequeño correcto; reutiliza `FieldHint`, diálogos y clases existentes, sin recortar accesibilidad.
