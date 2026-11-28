VEREDICTO: APROBAR  
P1: ninguno.  
P2/P3: ninguno. El coste de hasta 31 llamadas está documentado en el plan.  
EVIDENCIA: Inspección estática: sumas y promedio correctos; parser reutiliza el diario; CI registra el invariante y evita repetirlo. SQL y puertas: NO VERIFICADO, no se ejecutaron. Reporte en archivo: NO CREADO, filesystem de solo lectura.
```powershell
git show harness/rep-range-summary:supabase/migrations/20261129000100_branch_range_summary.sql | Select-String -Pattern 'read_branch_day_summary\(|security definer|revoke all|grant execute|v_orders_paid_amount::bigint'
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
    v_day_result := app_private.read_branch_day_summary(
    v_average := (((v_orders_paid_amount::bigint * 2) + v_orders_paid::bigint) / (2 * v_orders_paid::bigint));
revoke all on function app_private.read_branch_range_summary(uuid,jsonb)
grant execute on function app_private.read_branch_range_summary(uuid,jsonb) to app_api;
```