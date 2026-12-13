# M-22 · K3 capturas abiertas del cliente — evidencia

- Fecha: 2026-12-13. Unidad: `M-22` (W2, nivel C). Motor: DeepSeek V4.1 Flash.
- Cambio: spec E2E nueva `apps/web/e2e/journeys/journey-23-customer-open-captures.spec.ts`, añadida al job `Playwright journeys` de `.github/workflows/ci.yml` (proyectos `desktop` y `mobile`).

## Qué verifica la spec

Sobre el stack local real (PostgreSQL 17 + Auth stub + API + web) y una sesión de operador:

1. Siembra por API un cliente con dirección validada y abre un borrador de captura a domicilio desde la UI (`openCapture` → `startDeliveryCapture`), el mismo camino que usa el operador.
2. Abre la ficha con `?customerId=`: la región «Capturas abiertas» carga (no queda en error) y lista el borrador del cliente.
3. La fila muestra el folio completo (`C-<uuid>`), «Teléfono» y «Domicilio»; el enlace «Retomar» apunta a `/app/capture?draftId=<captureDraftId>` y cumple el target táctil (`min-h-11`).
4. El enlace abre el borrador seleccionado sin reclamarlo (`data-testid="linked-capture-draft"`, «Borrador cargado; pulsa Retomar para continuar.»), muestra el cliente y su teléfono, y sólo al pulsar «Retomar» dentro de la captura queda «Borrador abierto.».
5. Un segundo cliente sin borradores muestra el estado vacío «Sin capturas abiertas de este cliente en esta sucursal.», sin alertas y sin enlaces «Retomar».
6. El fixture `diag` de journeys adjunta `diagnostics.json` y falla con cualquier `pageerror`, `console.error`, 5xx o request fallida (consola/red limpias).

## Corridas

| Comando | Resultado |
|---|---|
| `pnpm --filter @super-restaurant/web exec tsc --noEmit --project tsconfig.e2e.json` | exit 0 |
| `pnpm --filter @super-restaurant/web exec eslint --max-warnings=0 --config ../../eslint.config.mjs e2e/journeys/journey-23-customer-open-captures.spec.ts` | exit 0 |
| E2E local | no ejecutable en esta máquina: sin Docker, sin PostgreSQL 17 local y stack detenido (B-3). Se mueve a CI como pide el plan. |

## Corrida en CI (real, verde)

PR #245, run [49123598388](https://github.com/RenanGomez/superRestaurant/actions/runs/49123598388), 2026-12-13. El paso «Run `<project>` journeys» del job `Playwright journeys` levantó el stack desechable sobre `postgres:17`, sembró catálogo/turno/sesiones y corrió la spec en ambos proyectos:

| Job | Resultado |
|---|---|
| Playwright journeys (desktop) | **21 passed (1.5 m)** + KDS 1 passed; journey-23: 5.9 s y 1.8 s |
| Playwright journeys (mobile, 390×844) | **19 passed (9.2 m)**; journey-23: 20.0 s y 1.2 s |
| PostgreSQL verification · Verify · Playwright smoke · Compose smoke | pass |

Con esta corrida M-22 queda `done`.
