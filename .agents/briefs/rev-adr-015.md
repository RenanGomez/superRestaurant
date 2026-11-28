# Brief rev-adr-015 (nivel D, revisor: codex, SOLO LECTURA)

No edites archivos. No commit, no push, no PR.

Revisa `docs/adr/ADR-015.md` (PR **#172**, escrito por el orquestador) con `git show docs/adr-015-fiscal-tax-report:docs/adr/ADR-015.md`.

Lo que debe cumplir:

1. **No decide por Emmanuel:** las decisiones 4 (impuesto incluido/desglosado) y 5 (CFDI) siguen abiertas y se citan desde `DECISIONS_PENDING.md`; la ADR se declara bloqueada.
2. **No contradice el spike:** el veredicto «faltan datos» y sus hechos (descuentos rechazados al confirmar, `snapshot.tax` es regla y no importe, `taxMinor` derivado al leer, sin cortesías, sin agregación SQL) coinciden con `docs/architecture/report-tax-sources.md` y con el código. Muestrea al menos cuatro citas con `rg`/`Select-String`.
3. **No habilita trabajo bloqueado:** la ADR no abre `rep-gross-net-tax`, no promete CFDI y no reabre la estrategia `largest-remainder-post-tax-line-total-v1`.
4. **Es coherente con AGENTS §9 y el catálogo de métricas:** nada de recálculo de historia ni aritmética en la web.

## Salida

Informe en `.agents/reports/rev-adr-015.md`, **máximo 12 líneas**:

```
VEREDICTO: APROBAR | APROBAR CON CAMBIOS | RECHAZAR
P1: <lista o "ninguno">
P2/P3: <lista o "ninguno">
EVIDENCIA: <bloque ``` con los comandos y su salida real>
```
