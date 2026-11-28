VEREDICTO: APROBAR
P1 (0): — (cuerpo idéntico al de `20261007000700`: 199 líneas iguales tras quitar el bloque `ordersPaid`; firma, `security definer`, `search_path` y cálculos intactos; redondeo `bigint` correcto y `count=0 → null`).
P2 (0): — (no se relajó ninguna aserción: `ordersPaid` y `cancellations` se volvieron más estrictas al añadir claves).
P3 (4): `supabase/tests/branch_day_summary_invariants.sql:368` — la 1ª cláusula reimplementa la misma fórmula del SQL (circular); el guard real es la 369 — dejar solo 369 o añadir comentario.
P3 (4): `supabase/tests/branch_day_summary_invariants.sql:367` — si un día del bucle tuviera `count=0`, el cast a `bigint` da NULL y 368-369 pasan vacuamente (hoy no ocurre: 3/4/2) — excluir el caso 0.
P3 (4): `supabase/tests/branch_day_summary_invariants.sql:348` — pagos del 2026-10-07 usan `s_a`, sesión cerrada el 2026-10-05; fixture inconsistente sin efecto en el promedio — usar una sesión del día.
P3 (4): `supabase/migrations/20261128000100_branch_day_summary_average_ticket.sql:6` — no re-emite owner/revoke/grant y depende de que `CREATE OR REPLACE` conserve el ACL; el verificador lo comprueba (READER_SQL) pero un comentario de una línea ayuda.

Nota: no escribí `.agents/reports/rev-sql-average-ticket.md` porque el modo plan es solo-lectura; este texto es el informe.

Evidencia ejecutada (solo lectura):
```
# git diff --stat main...feat/o7-sql-average-ticket
 .../run-branch-day-summary-schema-verification.ts  |   5 +
 ...128000100_branch_day_summary_average_ticket.sql | 211 +++++++++++++++++++++
 supabase/tests/branch_day_summary_invariants.sql   |  59 ++++++-
 3 files changed, 268 insertions(+), 7 deletions(-)

# comparación del cuerpo de la función (git show main:...0700 vs archivo nuevo)
old: 199 lines ; new: 199 lines
IDENTICAL apart from the ordersPaid change

# fórmula de redondeo (bigint truncado; casos)
100001/3 -> 33334  (2a+n)/(2n)=200005/6
1/2 -> 1           (2a+n)/(2n)=4/4      # medio hacia arriba
7/3 -> 2           (2a+n)/(2n)=17/6
0/0 -> null

# migración nueva
198: 'ordersPaid', v_paid || pg_catalog.jsonb_build_object('averageMinor',
7:   returns jsonb language plpgsql stable security definer set search_path = '' as $function$

# invariantes
359: or not (result->'ordersPaid' ? 'averageMinor')
360: or pg_catalog.jsonb_typeof(result->'ordersPaid'->'averageMinor') is distinct from 'null'
369: or abs(avg_minor * avg_count - avg_amount) >= avg_count

# verificador: orden y fallo cerrado
115: if (!existsSync(averageTicketMigrationPath)) throw new Error("LOCAL_AVERAGE_TICKET_MIGRATION_MISSING");
128: await admin.query(extractMigrationBody(averageTicketSql));
159: assert.deepEqual(baseline, postcheck);   // postcheck = baseline (sin residuo)
160: assert.deepEqual(migrated, { ...baseline, securityDefinerFunctions: baseline.securityDefinerFunctions + 1 });
```
NO VERIFICADO: el `95/94` de funciones viene del brief (no ejecuté el verificador en modo plan); las aserciones 159-160 sí garantizan `postcheck==baseline` y `+1` durante.