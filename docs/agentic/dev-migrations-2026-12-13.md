# Preflight de migraciones — 2026-12-13 (sin candidatas)

Ejecutado por Sonnet con el procedimiento de `docs/runbooks/migration-apply.md` (solo lectura).

## Resultado

- **Proyecto:** `zwbyiefqeujstyzysydn` (dev).
- **`lastRemote`:** `20261202000100`, igual que la última migración local.
- **`localMissingInRemote`:** solo `20260908000100`, documentada como ya aplicada de otra forma y excluida a propósito del staging. **No es una candidata real.**
- **`remoteMissingLocally`:** las cinco migraciones ADR históricas (`20260825000100`…`20260829000100`), esperadas por el runbook.
- **Catálogo:** 15 policies, 70 tablas protegidas, 166 funciones `SECURITY DEFINER`.

## Conclusión

**No hay nada que aplicar al remoto.** No se ejecutaron sondas, staging, `db push` ni postcheck; no se modificó el repo ni la base. Ningún bloqueo del cierre MVP 1.0 es de esquema remoto: los pendientes son de verificación (journeys/CI) y de paquete instalable.

## Hallazgo de herramienta: `sslrootcert` en la URL

Los scripts de verificación (`preflight:migrations`, `postcheck:migrations`) solo aceptan `sslmode` en la URL y rechazan cualquier otro parámetro. Para el preflight hubo que quitar `&sslrootcert=...` **en memoria**, sin editar `.env.adr010.local`; el CA se pasa por `SCHEMA_VERIFICATION_CA_CERT_PATH`.

- `SCHEMA_VERIFICATION_DATABASE_URL`: URL sin `sslrootcert` (con `sslmode=verify-full` y CA por variable).
- `supabase db push --db-url`: sí acepta y necesita `sslrootcert` en la URL.

Queda corregido en el runbook y en el prompt de Sonnet.
