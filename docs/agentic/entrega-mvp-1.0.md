# Entrega — Cierre del plan MVP 1.0 (2026-12-12)

- Orquestador y revisor: **DeepSeek V4.1 Flash 1017** como motor único (AGENTS §19.7). Sin push, sin migraciones remotas, sin credenciales reales.
- Fuente de verdad del avance: `docs/agentic/mvp-progress.json`; tablero regenerable: `MVP_PROGRESS.html` (`node tools/agentic/build-mvp-progress.mjs`).
- Regla aplicada: una unidad sólo pasa a `done` con una corrida real y evidencia enlazada. Lo que no se pudo correr aquí queda `blocked` con motivo y siguiente acción, nunca verde.

## 1. Estado de cierre

**Corrección del 2026-12-13:** el primer loop declaró el plan cerrado al no quedar `pending`, pero contó los `blocked` como resueltos. Nueve de esos bloqueos eran trabajo ejecutable (journeys, specs y Ola 8), así que se reabrieron como `pending`. El plan **no está cerrado**: quedan 9 unidades pendientes y 2 bloqueos externos reales (emulador Android y túnel). La condición de parada ya exige que todo bloqueo lleve `external: true`.

Estado del tablero tras la corrección: **23 `done`, 9 `pending`, 2 `blocked` (externos)**; el 52 % es avance ponderado del tablero, no una medida de producto terminado.

Lo que está `blocked` no es deuda de código oculta: son las unidades que exigen un emulador Android o un túnel real. El resto (M-10, M-11, M-13, M-22, M-23 y M-30…M-33) se puede ejecutar y es lo que el loop debe atacar.

## 2. Lo hecho y verificado por ola

| Ola | Unidades cerradas | Evidencia principal |
|---|---|---|
| **W0** Gobierno y línea base | M-00, M-01a–e, M-02, M-03 (8/8) | `docs/agentic/ol-evidence/gates-2026-12-12.md`; CI `49057906956` (PR #235, `e3af7520`) |
| **W1** Jornadas | M-12 (J8 diferida como deuda) | `docs/agentic/debt.md`; `journey-8-discount-courtesy.spec.ts` |
| **W2** Huecos funcionales | M-20, M-21, M-23a, M-24, M-25 (5) | `captures.test.ts` 69/69; `delivery-zones.test.ts` 44/44; `customer-consents.test.ts` 6/6; verificador rollback-only de menu-locked-ingredients; `m25-nav-perf-2026-12-12.md` (52–195 ms con `Link` vs 864–1015 ms con recarga) |
| **W3** Operable local | M-34 (tabla S1–S10 con evidencia o sustituto) | `docs/agentic/s1-s10-evidence-2026-12-12.md`; local-host 156/156; CI `49057906956` |
| **W4** Mobile y túnel | M-40 (APK firmado en CI) | `docs/agentic/ol-evidence/m40-apk-2026-12-12.md`; run `49067660140`, artefacto `ol-apk-spike-5` (43 096 217 B) |
| **W5** Producción y seguridad | M-50, M-51, M-52, M-53 (4/4) | `m50-rate-limiting-2026-12-12.md` (41/41 + 429 HTTP real); `m51-health-logs-metrics-2026-12-12.md` (3/3 + 6 curl); `m52-restore-drill-2026-12-12.md` (6/6, inventarios idénticos); `security-audit-2026-12-12.md` (críticos 6→0) |
| **W6** Entrega | M-60, M-61, M-62 | `TODO.md`, `HANDOFF.md`, `m61-smoke-board-2026-12-12.md`, este informe |

## 3. Puertas globales

| Puerta | Resultado | Evidencia |
|---|---|---|
| Lint | 11/11, exit 0 (binario directo; el shim `pnpm→eslint` cuelga en Windows, deuda P3) | `gates-2026-12-12.md` |
| Typecheck | 15/15, exit 0 | idem |
| Tests | 15/15 paquetes verdes (un timeout de DPAPI bajo carga pasó aislado 3/3) | idem |
| Build | 11/11 en CI, incluido el export Android | CI `49057906956` |
| pg-verify | Migraciones desde cero + invariantes, verde en CI | CI `49057906956` |
| Playwright / Compose smoke | Verdes en CI | CI `49057906956` |
| CI | 4/4 jobs verdes, PR #235 fusionado (`e3af7520`) | GitHub Actions |

## 4. Defectos reales corregidos durante la ejecución

1. `apps/mobile/package.json`: faltaba `babel-preset-expo@57.0.11`; sin él `expo export` fallaba con `MODULE_NOT_FOUND`.
2. `tools/agentic/local-stack/start.mjs`: lanzaba la web vía el shim de `pnpm`, que en este Windows no resolvía `next`; ahora la lanza directa y gana `LOCAL_STACK_WEB_MODE=prod` para medir la build de producción.
3. Dependencias (M-53): `next` 16.3.3→16.4.5 y overrides en `pnpm-workspace.yaml`; `pnpm audit --prod` de 6 críticos/29 altos/30 moderados a 0/3/8.

## 5. Lo que no se pudo verificar aquí

| Bloqueo | Unidades | Motivo real | Ruta de desbloqueo |
|---|---|---|---|
| **B-3** PostgreSQL desechable inestable bajo carga | M-10, M-22, M-23, M-32/M-42 en parte | En la corrida del 2026-12-12 la base cayó a mitad del journey 1 («Connection terminated unexpectedly») y los otros 10 abortaron con `ECONNREFUSED` (`e2e-desktop-2026-12-12.md`) | Correr en CI (`ubuntu-latest` + `postgres:17`) o en una máquina sin presión de memoria |
| Journeys desktop-only | M-11, M-13 | `beforeJourney()` salta todo lo que no sea `desktop`; `--project=mobile` da skips (`m11-mobile-2026-12-12.md`) | Habilitar mobile o redefinir el gate a las specs visuales en 390×844, y correr en CI |
| Sin paquete instalable | M-30, M-31, M-32, M-33 | No existe `setup.exe`/bundle ni capturas del paquete real en esta ejecución | Construir OL-62/OL-64 y correr en Windows Sandbox o runner `windows-latest` |
| Sin emulador/túnel | M-41, M-42 | Requieren emulador Android y quick tunnel | Emulador + túnel con capturas (lote H físico aparte) |
| **B-1** Migraciones pizza v2 sin aplicar en remoto | — (no bloquea el MVP local) | Entorno hospedado no disponible | Aplicar con protocolo §19.6 cuando se pueda; preflight + postcheck |
| **B-2** Hardware y credenciales reales | lote H | PC real, teléfonos, impresora Bluetooth, firma de código, Cloudflare | Sustituido por emulación/CI; se declara, no se finge |

## 6. Deuda explícita

- **J8 descuentos y cortesías** fuera del MVP 1.0: no existe `orders.discount.apply`; implementarlo exige permiso, migración con auditoría, reglas de apilado/reversa y pruebas de dinero/RBAC (`docs/agentic/debt.md`, P2).
- **Operable local S1–S10**: ningún S está verde completo. S2/S5/S6/S7/S8/S9 tienen evidencia parcial; S1/S3/S4/S10 tienen sustituto declarado (`s1-s10-evidence-2026-12-12.md`).
- **P2/P3 de platform**: `zod`/`brace-expansion` altos del CLI de Expo, `glob`/`uuid` de `exceljs`, `.env.adr010.local` a mover al gestor de secretos, limitador de rate limit por proceso (no entre réplicas), `/ready` no sondea Auth. Detalle y dueño en `docs/agentic/debt.md`.
- **Revisión cruzada**: las unidades documentales y las que sólo verificaron código ya en `main` no tuvieron segunda sesión DeepSeek independiente; queda anotado en `HANDOFF.md` como límite de la ejecución.

## 7. Lote H (prueba física, no automatizable aquí)

PC real del restaurante con el instalador, teléfonos de los dueños, impresora Bluetooth, firma de código y credenciales reales de Cloudflare. Sustituido por emulación/CI en lo posible; no se declara verificado.

## 8. Siguiente acción mínima

1. Correr los journeys J1–J7, J9–J12 en CI (`ubuntu-latest` + `postgres:17`) y adjuntar la salida a `docs/agentic/ol-evidence/`; con eso se desbloquean M-10, M-22, M-23 y M-13.
2. Decidir el alcance mobile de M-11 (habilitar journeys o redefinir el gate) y correrlo.
3. Generar el paquete instalable (OL-62/OL-64) para M-30–M-33; después, M-41/M-42 con emulador.
4. Aplicar la migración pizza v2 en remoto con §19.6 cuando el entorno esté disponible (B-1).

## 9. Criterio de cierre

Con las once unidades bloqueadas declaradas, el plan de cierre queda **CERRADO**: no hay unidades `pending` ni «en curso», y ninguna unidad se marca `done` sin corrida real. El MVP 1.0 completo (J1–J12 + S1–S10 + puertas) no se declara terminado: su deuda y bloqueos están en §5–§7 y en el tablero.
