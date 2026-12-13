# M-52 — Runbooks de deploy, respaldo y rollback: simulacro de restauración (2026-12-12)

- Fecha: 2026-12-12. Unidad: W5/M-52 «Runbooks de deploy, respaldo y rollback» (nivel D; sólo
  verificación y cierre, sin cambio de código de producto).
- Gate del plan: «Simulacro de restauración». Se cumple ejecutando el ensayo de
  `docs/runbooks/backup-restore.md` §6 (criterios 1–6) contra un PostgreSQL 17 desechable.
- Runbook verificado: `docs/runbooks/backup-restore.md` (existe y describe RPO/RTO, respaldo
  lógico, restauración por PITR y por `pg_restore`, ensayo obligatorio y verificación posterior).
  Runbooks de apoyo ya presentes: `docs/runbooks/deploy.md`, `docs/runbooks/rollback.md`.
- Implementación existente contrastada: `apps/local-host/src/backup.ts` + `backup.test.ts`
  (respaldo del host local) y las migraciones SQL como única autoridad del esquema.

## Entorno y desviación declarada

- Windows 10/11, Node 22.20, cliente servidor **PostgreSQL 17.6 portable** en
  `.cache/postgres-local/pgsql/bin` (mismo binario que usan los verificadores rollback-only).
- El daemon de Docker no estaba disponible en esta sesión, así que el ensayo §6 (que usa
  `docker run postgres:17`) se ejecutó con un **clúster local desechable equivalente** de PG17
  (initdb + pg_ctl en loopback, puerto efímero, contraseña aleatoria), sin contenedor. Se
  aplican los mismos criterios, no una variante laxa.
- El arnés fue un script temporal **no versionado** (`.tmp/m52-restore-drill.mjs`), igual que en
  M-51/M-50: no se agregó código de producto. El procedimiento queda descrito aquí y en el
  runbook §6; es reproducible con `pg_dump`/`pg_restore`/`psql` y un PG17 desechable.

## Procedimiento ejecutado (resumen exacto)

1. `initdb` (`--auth-host=scram-sha-256 --auth-local=scram-sha-256 --encoding=UTF8 --locale=C
   --no-sync`) y `pg_ctl start` en `127.0.0.1:<puerto efímero>`.
2. Roles de clúster `anon`, `authenticated`, `service_role`; bases `sr_src` y `sr_dst`.
3. Shim mínimo de Auth en ambas bases: esquema `auth`, `auth.users(id,email,deleted_at,
   raw_user_meta_data)` y `auth.uid()`.
4. Aplicar **las 97 migraciones** de `supabase/migrations/` en orden a `sr_src`.
5. Sembrar datos mínimos verificables: 1 `auth.users`, 1 `app.restaurants` (con
   `time_zone='America/Hermosillo'`), 1 `app.branches`.
6. `pg_dump --format=custom --schema=app --schema=app_private --schema=app_rls`.
7. `pg_restore --list` (inventario del dump) y `pg_restore --exit-on-error` a `sr_dst`, midiendo
   el tiempo de restauración.
8. Comparar inventario de seguridad y conteos de datos entre origen y destino.
9. Limpieza: `pg_ctl stop`, borrado del dump/lista y del directorio del clúster; verificación de
   que no quede proceso ni archivo temporal.

## Salida literal (exit 0)

```json
{"status":"ok","runId":"10d0d8bba39e417e","migrationsApplied":97,"restoreSeconds":1.3,"tableDataEntries":75,"source":{"security":{"secured_tables":70,"policies":15,"secdef_fns":166},"data":{"restaurants":1,"branches":1,"orders":0,"payments":0,"cash_movements":0,"cancellations":0,"financial_audit_events":0}},"restored":{"security":{"secured_tables":70,"policies":15,"secdef_fns":166},"data":{"restaurants":1,"branches":1,"orders":0,"payments":0,"cash_movements":0,"cancellations":0,"financial_audit_events":0}}}
```

## Criterios de aprobación del ensayo (runbook §6)

| # | Criterio | Resultado |
|---|---|---|
| 1 | `pg_restore` termina con exit 0 y `--exit-on-error` | **cumple**: exit 0 |
| 2 | Inventario de seguridad coincide origen/destino | **cumple**: 70 tablas con RLS forzada, 15 políticas, 166 funciones definer en ambos |
| 3 | Conteos de tablas financieras y auditoría coinciden | **cumple**: orders/payments/cash_movements/cancellations/financial_audit_events = 0 en ambos; restaurantes y sucursales sembrados = 1 y 1 en ambos |
| 4 | `restore_seconds` medido y comparado con RTO (≤ 60 min base) | **cumple**: 1.3 s de `pg_restore` sobre esquema vacío sembrado (no representativo de tamaño de producción; ver límites) |
| 5 | No queda contenedor, dump ni dato temporal | **cumple**: `pg_ctl stop`, dump/lista borrados, directorio `m52-*` eliminado; sin procesos `postgres.exe` remanentes |
| 6 | Repetir con el flujo transaccional local | **cumple**: `test:http:local -- --local-disposable-only` → **9/9 tests pass, 0 fail, 0 skipped**, 65.9 s |

### Criterio 6 — salida literal (cola TAP)

```
1..9
# tests 9
# suites 0
# pass 9
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 65907.9345
```

Comando ejecutado (workdir `apps/api`):

```
node ../../node_modules/typescript/bin/tsc --project tsconfig.test.build.json
node .test-dist/http-flow.local.test.js --local-disposable-only
```

Subpruebas verdes: caja/pedido/cambio/propina/corte X con replay e idempotencia; entrega
telefónica con repartidor y liquidación efectivo; mitades y mitades a nivel producto; tarjeta +
transferencia con corte; cancelación de orden con obligación de devolución; resumen del día;
inventario por receta; contrato HTTP de inventario (401/403/400/404/409), totales del servidor y
aislamiento entre restaurantes.

## Alcance y límites honestos

- El ensayo valida **consistencia lógica** (estructura, RLS, funciones definer, ACL y filas) y que
  el respaldo restaura en un destino vacío. No valida PITR, identidades de Auth ni Storage, que el
  runbook ya declara fuera del dump lógico y cubiertos por respaldo administrado.
- `restoreSeconds=1.3` corresponde a un esquema sembrado con 2 filas, no a un volumen de
  producción; el RTO real de producción se mide en el entorno hospedado con datos reales.
- No se tocó Supabase remoto, ni credenciales, ni se aplicó ninguna migración; el clúster fue
  desechable y se eliminó al final. Sin push.
- Docker no estuvo disponible; se usó PG17 portable. La equivalencia es de criterios, no de
  herramienta.
