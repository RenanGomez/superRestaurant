# PLAN DE CIERRE MVP 1.0 — ejecución autónoma

- Versión: 1.0 (2026-12-12).
- Autor: orquestador de la sesión (DeepSeek V4.1 Flash 1017). Todos los workers y revisores de esta ejecución son DeepSeek V4.1 Flash; no se usa ningún otro modelo (decisión explícita de Emmanuel, prevalece sobre AGENTS §19.4).
- Este documento **no existía en el repositorio** con ese nombre. Se crea a partir de `docs/plans/mvp-cierre-2026-11-22.md` (definición de MVP 1.0), `docs/plans/operable-local/PLAN.md` (S1–S10), `TODO.md` y `HANDOFF.md`. Sustituye a `docs/plans/mvp-cierre-2026-11-22.md` como plan operativo vigente; ese documento queda como antecedente.
- Seguimiento vivo: `MVP_PROGRESS.html` (raíz del repo, standalone), `TODO.md`, `HANDOFF.md` y este archivo. La fuente de datos del tablero es `docs/agentic/mvp-progress.json`, regenerada con `node tools/agentic/build-mvp-progress.mjs`.
- Regla de oro: **una tarea no se cierra por lo que dice un documento, sino por una corrida reproducible con evidencia**. Toda evidencia va a `docs/agentic/ol-evidence/` o `docs/agentic/` con comando, salida y fecha.

---

## 1. Qué es el MVP 1.0

Decisión de Emmanuel (TODO P0, 2026-09-04): **v1.0 = Fases 0–2, online-first, con Mobile como requisito de salida**. A eso se suma el plan «Operable local» (ADR-018), que define el producto instalable en una PC del restaurante y publicable por túnel.

El MVP 1.0 está terminado cuando se cumplen **las tres condiciones**:

1. **Jornadas J1–J12 verificadas de forma automatizada** (Playwright contra el stack local real: PostgreSQL 17 + Auth stub + API + web), en escritorio 1366×800 y 390×844, con consola y red limpias. J8 (descuentos/cortesías) sólo cuenta si su comando autorizado existe; hoy está diferida y se marca como deuda explícita, no como verde.
2. **Criterios S1–S10 del plan Operable local con evidencia automatizada** (ver §5 para la sustitución de cada verificación humana).
3. **Puertas globales verdes**: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pg-verify` (migraciones desde cero + invariantes) y CI de GitHub Actions en verde.

Fuera del MVP 1.0 (deuda posterior, no bloquea): Fase 3 offline completa más allá de M2, CFDI/PAC, pasarela/terminal integrada, fases 5–8, firma de código y promociones/lealtad.

---

## 2. Auditoría de partida (2026-12-12)

Lo construido está muy por delante de lo aceptado. El cuello de botella histórico fue la verificación humana intermedia (61 tareas en REVIEW, 0 filas de «Día operable» en DONE). Esta ejecución sustituye esa verificación por corridas automatizadas.

| Bloque | Peso | Construido | Aceptado | Brecha principal |
|---|---:|---:|---:|---|
| F0 Fundaciones (monorepo, auth, RBAC, esquema, CI) | 10 | 100 % | 100 % | — |
| F1 POS online (mesas, menú, órdenes, KDS, caja) | 15 | 100 % | 85 % | journeys automatizados sin corrida reciente registrada |
| Captura multicanal, clientes, direcciones, zonas | 12 | 92 % | 40 % | K0-B (contacto de Recoger, «Domicilio exige cliente»), `resolveAddress`, K3 |
| Menú, tamaños, pizza V2 | 12 | 90 % | 30 % | migraciones pizza v2 sin aplicar en remoto; segunda familia de revisión |
| Caja: cobro, cambio, transferencia, pagos divididos, corte | 10 | 95 % | 50 % | verificación automatizada de J9/J11 |
| Entregas y repartidor | 7 | 90 % | 40 % | zona CP 85860 en remoto; J7 |
| KDS e impresión | 8 | 85 % | 40 % | notificación «platillo listo»; impresión Bluetooth (fuera de MVP) |
| Mobile meseros | 12 | 70 % | 20 % | cobro/nota, build Android, prueba en dispositivo/emulador |
| Operable local (S1–S10) | 20 | 75 % | 35 % | Ola 8 completa (instalación limpia, día sobre paquete, resiliencia, guías) |
| Salida a producción (deploy, respaldo, observabilidad, rate limiting) | 14 | 60 % | 30 % | rate limiting, runbooks, simulacro de restauración |
| **Total** | 120 | **≈82 %** | **≈45 %** | |

Evidencia de partida: `HANDOFF.md` (olas 1–17 y OL-73/OL-62), `docs/agentic/status.md`, `docs/agentic/m2-offline-signoff.md`, `docs/agentic/debt.md`, historial Git (`9acbcc97` en `docs/ol-debt-ola17`).

---

## 3. Reglas de ejecución de esta sesión

- **Un solo motor**: DeepSeek V4.1 Flash 1017 para orquestación, implementación y revisión. La revisión cruzada se hace con una **sesión DeepSeek independiente** (contexto limpio) sobre el diff, no con el mismo hilo que escribió.
- **Niveles de rigor** de AGENTS §19.2 se mantienen; lo que cambia es el ejecutor. Nivel A (dinero, tenancy, SQL, sync, auth) exige prueba de dominio + integración/PostgreSQL rollback-only + revisión independiente.
- **Autonomía total** de AGENTS §19.6: no se espera aprobación humana. Las acciones críticas (migración remota, push/merge, credenciales) siguen el protocolo de seguridad de esa sección.
- **Sustitución de verificación humana** (§5): toda comprobación que antes hacía Emmanuel se reemplaza por Playwright/HTTP/SQL automatizado con captura de evidencia.
- **Cierre de tareas**: una fila REVIEW pasa a DONE cuando existe (a) corrida automatizada que la cubre, (b) puertas verdes del paquete, (c) revisión independiente sin P1 abiertos. Los P2/P3 se documentan en `docs/agentic/debt.md`.
- **Después de cada cambio visible**: actualizar `TODO.md`, `HANDOFF.md`, `docs/smoke/smoke-<fecha>.data.json` + HTML y `MVP_PROGRESS.html`.
- **Prohibido**: `alert/confirm/prompt`; cálculos de dinero en cliente; filtros de tenancy sólo en UI; tocar `dist`, `build`, `.next` o migraciones ya aplicadas.

---

## 4. Olas de ejecución

Estado vivo por item: `MVP_PROGRESS.html`. Resultado de la corrida del 2026-12-12: **W0 cerrada al 100 %** — lint, typecheck, tests, build de los 11 paquetes (mobile incluido), pg-verify, Playwright smoke y Compose smoke verdes en CI (PR #235, fusionado como `e3af7520`). El 2026-12-13 se cerró **W1 completa**: J1–J12 (salvo J8 diferida) en escritorio y 390×844 y las 11 filas de «Día operable» con ruta de UI (run 49116311119, PR #244). W2–W6 siguen pendientes.

Cada ola termina con puertas verdes y su fila actualizada en el tablero. IDs `M-*` son de esta ejecución; `OL-*` remiten al plan Operable local.

### W0 — Gobierno, tablero y línea base (nivel D + B)

| ID | Entregable | Gate | Estado |
|---|---|---|---|
| M-00 | `MVP_PROGRESS.html` standalone + generador (`tools/agentic/build-mvp-progress.mjs`, `docs/agentic/mvp-progress.json`) | HTML abre sin red, datos renderizados, sin dependencias externas | hecho al inicio |
| M-01 | Línea base de puertas globales (lint/typecheck/test/build) con log en `docs/agentic/ol-evidence/gates-2026-12-12.md` | 4/4 exit 0 | en curso |
| M-02 | Instructivo de proyecto actualizado: AGENTS §19.7 (modo DeepSeek único + MVP 1.0) | `git diff --check` | pendiente |
| M-03 | Stack local real levantado y sesiones E2E guardadas | `stack.json` + `playwright/.auth/user.json` | pendiente |

### W1 — Jornadas J1–J12 y «Día operable» (nivel B/C)

| ID | Entregable | Gate | Estado |
|---|---|---|---|
| M-10 | Corrida J1–J7, J9–J12 en escritorio | Playwright `--project desktop`, 11/11 verdes o skip justificado | pendiente |
| M-11 | Corrida J1–J12 en 390×844 | Playwright `--project mobile` | hecho 2026-12-13 (11/11 en CI, PR #242) |
| M-12 | J8 descuentos/cortesías: decidir deuda o implementar comando autorizado | ADR/deuda documentada | pendiente |
| M-13 | Cierre «Día operable» D1–D7/T1–T4 con evidencia de M-10/M-11 | filas a DONE en TODO | hecho 2026-12-13 (11/11 filas; PR #244) |

### W2 — Huecos funcionales del MVP

| ID | Entregable | Nivel | Gate | Estado |
|---|---|---|---|---|
| M-20 | K0-B: contacto de Recoger + regla «Domicilio exige cliente» en servidor | A | migración + prueba dominio + HTTP | pendiente |
| M-21 | `resolveAddress`: `settlement_unknown` sin propagar `settlementId` | B | unitaria + HTTP | pendiente |
| M-22 | K3: capturas abiertas del cliente | C | E2E + consola limpia | pendiente |
| M-23 | `crm-consent-endpoint` + `crm-preferences` + `crm-consent-web` | B | HTTP + SQL + UI | pendiente |
| M-24 | `menu-locked-ingredients` (dry-run + paso de datos) | A | dry-run + invariantes | pendiente |
| M-25 | `web-nav-perf-r1`: `loading.tsx`, llamadas en paralelo, `Link` | B/C | build + navegación medida | pendiente |

### W3 — Operable local, Ola 8 (S1, S2, S3, S4, S6, S7, S8)

| ID | Entregable | Nivel | Gate | Estado |
|---|---|---|---|---|
| M-30 / OL-80 | Instalación limpia (`setup.exe`) en Windows Sandbox o runner `windows-latest`; primer arranque < 90 s | B | log + tiempos + `/estado` verde | verde (run 49183580224) |
| M-31 / OL-81 | `apps/web/e2e/operable-local.spec.ts` sobre el paquete: bienvenida → D1–D7/T1–T4 → corte | B | Playwright desktop + 390×844 | verde (run 49206440588) |
| M-32 / OL-83 | `tools/release/chaos.mjs`: matar Postgres/API/supervisor, reinicio, restauración de respaldo | A | 0 operaciones perdidas + vuelta automática | verde (run 49218902169) |
| M-33 / OL-84 | Guía del dueño + runbook del técnico contra capturas reales | D | revisión documental | hecho 2026-12-14 (`docs/guias/dueno.md`, `docs/runbooks/tecnico-instalacion.md`) |
| M-34 | Cerrar S1–S10 en el tablero con ruta de evidencia | D | tabla S1–S10 completa | pendiente |

### W4 — Mobile y túnel (S5)

| ID | Entregable | Nivel | Gate | Estado |
|---|---|---|---|---|
| M-40 | APK firmado en CI (`ol-apk-spike`) y artefacto descargable | B | workflow verde + APK | pendiente |
| M-41 | Emparejamiento por QR + login por túnel en emulador | B | emulador + capturas | pendiente |
| M-42 | Modo avión: 3 operaciones encoladas → reconexión → sync sin duplicados | A | E2E offline + ledger | hecho 2026-12-17 (Samsung SM-A525M, APK run 50208253500; `docs/agentic/ol-evidence/m42-phone-2026-12-17.md`) |

### W5 — Producción, seguridad y observabilidad

| ID | Entregable | Nivel | Gate | Estado |
|---|---|---|---|---|
| M-50 | Rate limiting en auth, pagos y caja | A | pruebas de límite + 429 | pendiente |
| M-51 | Health/readiness + logs con `correlationId` + métricas mínimas | B | `curl` + prueba | pendiente |
| M-52 | Runbooks de deploy, respaldo/restauración y rollback | D | revisión + simulacro | pendiente |
| M-53 | Auditoría de seguridad: RBAC, sanitización, secretos | A | checklist + hallazgos | pendiente |

### W6 — Entrega

| ID | Entregable | Gate | Estado |
|---|---|---|---|
| M-60 | `TODO.md` y `HANDOFF.md` al día | coherencia + `git diff --check` | pendiente |
| M-61 | Smoke HTML de la fecha + `MVP_PROGRESS.html` al 100 % de lo verificable | abre y refleja evidencia | pendiente |
| M-62 | Informe de entrega final (`docs/agentic/entrega-mvp-1.0.md`) con lo hecho, lo verificado y el lote físico pendiente | revisión | pendiente |
| M-63 | Paquete de escritorio para usuario final (post-smokes): instalador `setup.exe` con acceso directo en el escritorio; doble clic en el icono arranca los servicios y abre el navegador automáticamente con nombre visible «superRestaurant · Vittorinos» y URL local amigable (`<sucursal>.superrestaurant.local` vía Caddy/hosts o fallback `https://localhost:8443`); cuenta/restaurante pre-sembrados o onboarding, certificado local confiable y autoarranque opcional | Prueba limpia en Windows: instalar una vez, doble clic en el icono y entrar sin pasos técnicos; smokes 2026-12-15 (web + sección 9 móvil) resueltos antes de iniciar | pendiente (depende de smokes; decisión 2026-12-17) |

---

## 5. Sustitución de verificaciones humanas

| Verificación humana anterior | Sustituto automatizado |
|---|---|
| «Probar D1–D7 en la UI» | Specs `apps/web/e2e/journeys/*` contra stack local real, desktop y 390×844, con auditoría de consola/red |
| «Revisar visualmente» | Playwright + capturas en `docs/agentic/visual-<fecha>/`; asserts de layout y targets ≥ 44 px |
| «Aprobar la migración» | Rollback-only en PostgreSQL 17 desechable + `--dry-run` exacto + postcheck + registro en `docs/agentic/dev-migrations-*.md` |
| «Probar en un dispositivo» | Emulador Android por túnel + CI; la prueba física queda como lote H documentado, no como bloqueo de código |
| «Instalar en una PC limpia» | Windows Sandbox o runner `windows-latest` con el `setup.exe` del release |
| «Revisar el diff» | Sesión DeepSeek independiente con criterios de `/ponytail-review`; P1 bloquea, P2/P3 a deuda |
| «Aprobar DONE» | Puertas de AGENTS §19.6 + evidencia enlazada |

Lo que **no** se puede automatizar aquí y se declara abiertamente: hardware físico (impresora Bluetooth, teléfonos de los dueños, PC real del restaurante), firma de código y credenciales reales de Cloudflare. Se sustituye por emulación/CI y se documenta como lote H.

---

## 6. Riesgos y bloqueos reales

1. **Acceso remoto a Supabase**: las migraciones de pizza v2 (`20261120000100`, `20261120000200`, `20261121000100`) siguen sin aplicar en remoto. El producto local no depende de ellas; el entorno hospedado sí. Se aplican con §19.6 cuando el entorno lo permita; si no, el MVP local no se bloquea.
2. **Android/EAS**: sin secretos de firma reales, el APK se firma con keystore de CI y se distribuye como artefacto interno; la publicación en Play Store queda fuera de alcance.
3. **Cloudflare**: sin cuenta/dominio, S5 se prueba con quick tunnel; el túnel con nombre queda documentado.
4. **Tiempo de máquina**: los gates completos y PostgreSQL desde cero tardan; se ejecutan en serie y con logs, nunca en paralelo sobre el mismo recurso.

---

## 7. Definición de terminado del plan

El plan se considera ejecutado cuando:

- `MVP_PROGRESS.html` muestra todas las olas en `done` o `blocked` con motivo y evidencia, sin items «en curso» huérfanos;
- J1–J12 (salvo J8 diferida) y S1–S10 tienen evidencia enlazada;
- CI de `main` está verde y las puertas locales coinciden;
- `TODO.md` no tiene filas de «Día operable» en REVIEW sin evidencia;
- `HANDOFF.md` contiene el informe final con deuda, lote H y siguiente acción;
- existe `docs/agentic/entrega-mvp-1.0.md`.
