I'll start by reading the reference ADR and verifying the repo facts cited in the brief.
PowerShell lacks `grep`; I'll use ripgrep/Select-String equivalents.
Estado: REVIEW — `docs/adr/ADR-014.md` (65 líneas: 5 secciones, 4 decisiones, 9 límites con números, 5 invariantes, 7 alternativas), único archivo; sin commit; `git diff --check` exit=0.
Evidencia citada en el ADR: `reports.ts:83/15/16/254/323/327`, `apps/api/src/reports.ts:13,74-78`, `reports.controller.ts:22`, `AGENTS.md:167`; sin emojis ni UUIDs (`emoji_match=False`, `uuid_match=False`).
Hallazgo: `docs/architecture/metrics-catalog.md` no existe (`Test-Path` = False); queda a cargo de `m4-metrics-catalog`.
NO VERIFICADO: bundle y versión de `exceljs` y `pdfkit` (no instalados en el repo); bytes reales por fila del export.
```text
> git status --short
?? docs/adr/ADR-014.md
> Select-String -Path docs/adr/ADR-014.md -Pattern '^## '
7:## 1. Contexto
20:## 2. Decisión
27:## 3. Consecuencias y límites operativos
47:## 4. Invariantes y verificación
57:## 5. Alternativas descartadas
```
Siguiente: revisión cruzada y merge; la implementación queda como tarea de la Ola 7.