# Brief rev-sql-average-ticket (revisión de par, solo lectura, escritor: dsh)

**No edites archivos. No hagas commit ni push.**

## Qué revisas

El diff de gemini en la rama `feat/o7-sql-average-ticket`:

```
git diff main...feat/o7-sql-average-ticket
```

Contrato: `.agents/briefs/sql-average-ticket-sql.md` y `docs/plans/plan-2026-11-28-ola7-exportaciones.md` §3.

Hay **tres archivos**: la migración nueva, el verificador de operaciones y los invariantes SQL. El verificador ya corrió en verde
(`branch_day_summary_rollback ok`, 95 funciones durante y 94 en el postcheck); tu trabajo es la revisión estática.

## Criterios

1. **P1 — ¿se tocó algo más que `ordersPaid`?** Compara la función nueva con `supabase/migrations/20261007000700_cancellation_actor_and_summary.sql:117-316` (usa `git show main:supabase/migrations/20261007000700_cancellation_actor_and_summary.sql`). Solo debe cambiar el valor de `ordersPaid` en el `return`. Cualquier cambio en cálculos, grants, `security definer`, `search_path` o firmas es P1.
2. **P1 — redondeo**: ¿`(amount*2 + count) / (2*count)` con `bigint` da medio hacia arriba para importes no negativos? ¿`count = 0` produce `null` y no división por cero? ¿Se usa `::bigint` y no `numeric`/`float`?
3. **P1 — el verificador aplica la migración nueva de verdad**: dentro de la transacción rollback-only, tras la candidata; y falla cerrado si el archivo falta. ¿El orden deja `postcheck` con 94 funciones (sin residuo)?
4. **P1 — invariantes que podrían pasar en falso**: ¿el caso del día vacío comprueba que la clave **está** y es `null` (no ausente)? ¿La propiedad de redondeo es real y no una tautología?
5. **P2**: ¿alguna aserción existente se relajó para que pasara en vez de adaptarse correctamente?
6. **P3**: comentarios que mienten, nombres, longitud.

## Salida (`.agents/reports/rev-sql-average-ticket.md`, máximo 15 líneas)

```
VEREDICTO: APROBAR | RECHAZAR
P1 (<n>): <archivo:línea> — <qué> — <cómo corregirlo>
P2 (<n>): ...
P3 (<n>): ...
```
