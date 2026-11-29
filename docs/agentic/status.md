# Estado del loop

Actualizado: 2026-11-30 (Ola 8, corte 2 cerrado: XLSX, PDF y botones por formato)

- **Ola 8, corte 2 (PR #178 el API; la web en su PR):**
  - `rep-export-xlsx` **DONE**: `GET /reports/branch-range/export?format=xlsx` genera un libro real con
    `Resumen`, `Por día`, `Canales`, `Métodos`, `Turnos` y `Movimientos`; importes enteros en centavos con
    `moneda` aparte y sin formato de miles; streaming por encima de 2 000 filas.
  - `rep-export-pdf` **DONE**: `format=pdf` con portada (sucursal, rango, zona, moneda y fecha), una tabla
    por día y los totales literales; `pdfkit`, sin navegador headless.
  - `rep-screen-formats` **DONE**: tres botones CSV/Excel/PDF con estado y alerta independientes; el proxy
    de la web reenvía el formato y su `accept` con un guard cerrado.
  - **P1 de la revisión cruzada corregido**: las ramas binarias devuelven `StreamableFile`; un `Buffer`
    plano lo serializaba Express como `{"type":"Buffer","data":[…]}`. Prueba HTTP real con bytes `PK` y
    `%PDF-`.
  - **Pase visual 2/2** (`reports-day.spec.ts`, 1366×800 y 390×844) con descarga real de los tres formatos
    y auditoría de consola/red repetida tras las descargas; capturas en `docs/agentic/visual-2026-11-28/`.
    Las capturas usan `caret: "initial"` porque la inyección de `caret-color` de Playwright provocaba un
    mismatch de hidratación intermitente si la captura ganaba la carrera a React.
  - **Sin migración.** `lastRemote=20261129000100`; nada nuevo que aplicar.
  - **Desviaciones:** codex perdió el ejecutor otra vez (shell colgado, sin diff) y su XLSX pasó a gemini,
    que a su vez había fallado una vez por un backend sin conversación; dsh se cayó dos veces pero dejó el
    diff completo (pantalla, correcciones y PDF). Los tres motores escribieron código.
  - **Corte 2b:** `rep-export-filters` (canal y método en servidor) queda **blocked**; exige migración sobre
    las funciones del día y del rango y no se filtra en el cliente.

- **M1:** cerrado. **M2: cerrado en su alcance técnico.** `o0-purge-wire`, `o0-leader-wire` y
  `o0-device-registry` están fusionados y probados (#138, #147, #148), y la deuda del proxy de sync quedó
  cerrada en #163. Las **puertas humanas** siguen abiertas en `docs/agentic/m2-offline-signoff.md`:
  dispositivo real (mobile/KDS), impresora Bluetooth, ratificación del ASAP 15/30 min y la prueba única
  del operador.
- **M3 inventario: 100 % del alcance fusionado.** `lastRemote=20261129000100` tras aplicar la migración del
  rango con §19.6 (`docs/agentic/dev-migrations-2026-11-29.md`).
- **Ola 8, corte 1 (fusionado en `main` `0cca0a80`, #168–#175):**
  - `rep-range-summary` **DONE (#171)**: `BranchRangeSummaryV1` + parser cerrado y
    `app_private.read_branch_range_summary` que itera el lector del día, suma en SQL y calcula el promedio
    del periodo con la fórmula del día. Invariantes con día vacío en medio, `53333 ≠ 60000`, `100001/3 →
    33334` y 32 días rechazados. Migración aplicada a dev con protocolo completo.
  - `spike-report-tax-sources` **DONE (#168)**: veredicto **faltan datos**; los descuentos no se persisten
    al confirmar, no hay cortesías y el impuesto solo vive como regla de línea. De ahí sale **ADR-015**
    (#172), propuesta bloqueada por las decisiones 4 y 5.
  - `fix-csv-ticket-null` **DONE (#170)**: `averageMinor: null` deja `ticket=` vacío, nunca `ticket=null`.
  - `o7-p3-items-42501` **DONE (#169)**: solo `INVENTORY_ACTOR_FORBIDDEN` es 403; un `permission denied`
    real del motor pasa a 503.
  - `rep-export-range-csv` **DONE (#173)**: CSV del periodo con `fecha` primero y bloque `rango,totales`;
    el archivo diario no cambia.
  - `rep-range-endpoint` **DONE (#174)**: `POST /reports/branch-range` y `GET /reports/branch-range/export`
    con los códigos del export del día y `REPORT_RANGE_REJECTED` con `from`/`to`/`maxDays` siempre presentes.
  - `rep-screen-range` **DONE (#175)**: selector de periodo en `/app/reports/day`, tarjetas del rango,
    tabla por día y descarga del periodo; el detalle del día conserva su vista y su CSV.
  - Pase visual **2/2** (`reports-day.spec.ts`, 1366×800 y 390×844) con consola y red limpias y descargas
    reales de `range-summary_*.csv` y `day-summary_*.csv`; capturas en `docs/agentic/visual-2026-11-28/`.
- **Puertas de la ola:** shared-types `build`/`test` en 0; API `test`, `typecheck`, `lint`, `build`,
  `verify:branch-day-summary-schema:rollback` (`status=ok`, `+2` funciones, `local_cleanup stopped=true`) y
  `test:http:local` **9/9** en 0; web `test`, `typecheck`, `lint`, `build` y `e2e:typecheck` en 0; CI verde
  en #168–#175.
- **Revisión cruzada:** codex revisó el spike (P1 documental corregido), el rango (APROBAR), el CSV
  (APROBAR) y el endpoint (un P1 del cuerpo 400, corregido); las revisiones que no pudieron ejecutar
  pruebas lo declararon y el orquestador corrió las puertas. dsh se cayó dos veces (crash de Bun y watchdog)
  y codex perdió el ejecutor dos veces; la migración y el endpoint pasaron a gemini.
- **Deuda nueva en `debt.md`:** `authorizeBranch` disfraza un `42501` de membresía como 403 (P2); puerto con
  `rangeSummary` opcional; 504 del rango sin prueba propia; envíos/canceladas del periodo sin total en el
  contrato (P3).
- **Puerta humana pendiente:** la prueba única del operador sigue sin registrarse; ninguna fila de «Día
  operable» pasa a DONE. `o5-compras-ui-read` sigue en REVIEW por la cuenta `viewer`/`auditor`.
- **Siguiente:** Ola 8 corte 2 (XLSX, PDF, botones por formato y filtros por canal/método en servidor), ya
  desbloqueado porque el CSV del rango está en `main`. Plan:
  `docs/plans/plan-2026-11-29-ola8-rango-y-formatos.md` §3; prompt en
  `docs/agentic/prompt-siguiente-sesion-2026-11-30-ola8c2.md`.
