# Brief rev-o6-compras-ui (revisión de diff, codex, solo lectura)

NO escribas código, NO commitees, NO hagas push, NO ejecutes PostgreSQL ni Playwright. Solo lees y escribes tu informe.

## Qué revisar

Rama `feat/o6-rbac-compras-read` (PR #152, nivel B/C), dos commits sobre `main`:

```
git diff main...feat/o6-rbac-compras-read
git show 66f9c11d --stat
```

Archivos: `packages/shared-types/src/index.ts`, `apps/api/src/auth/rbac-policy.ts`, `packages/shared-types/src/rbac-policy.runtime.test.ts`, `apps/web/src/lib/inventory-access.ts(.test.ts)`, `apps/web/src/app/app/inventario/{page,inventory-workspace,purchasing-panel}.tsx`, `apps/web/package.json`, `apps/web/tsconfig.test.build.json`.

Contexto: el panel de compras no cargaba nada si el rol no era `owner/admin/manager`, aunque el API ya autoriza las lecturas con `catalog.read`. El cambio separa lectura (`canRead`) de escritura (`canManage`).

## Focos (en este orden)

1. **Regresión de escritura:** ¿alguna acción de escritura quedó visible o ejecutable con `canRead` y sin `canManage`? Revisa cada `canManage` del panel: «Nuevo proveedor», «Nueva orden», editar/activar proveedor, «Recibir orden» (que además exige `deviceStatus === "ready"` y `deviceId !== ""`), y los diálogos.
2. **Regresión de lectura:** ¿alguna lectura quedó detrás de `canManage` por descuido, o el detalle de orden ya no se pide al seleccionar? ¿Los `useEffect` dependen correctamente de `canRead` (arrays de dependencias completos, sin bucles)?
3. **Una sola fuente de permisos:** ¿queda alguna lista de roles copiada en la web? ¿El reexport del API deja los 11 importadores intactos y sin segunda copia de la matriz? ¿La matriz movida es idéntica permiso a permiso (compárala contra `git show main:apps/api/src/auth/rbac-policy.ts`)?
4. **Pruebas:** ¿el test del helper puede fallar de verdad (ocho roles lectores, negativo de `kitchen`/`courier`, gestión solo de tres, entradas hostiles)? ¿Falta el caso de que un rol lector no vea el botón (no es testeable sin DOM: dilo y no lo pidas)?
5. **Accesibilidad y copy:** tres estados de cabecera con `role="status"` donde toca, sin `alert/confirm/prompt`, sin UUIDs visibles, targets `min-h-11`.

## Reporte

`agents_out/reports/rev-o6-compras-ui.md` (el harness lo mueve a `.agents/reports/`), máximo 20 líneas:

1. `VEREDICTO: APROBAR` o `VEREDICTO: CAMBIOS`.
2. Hallazgos `P1`/`P2`/`P3` con `archivo:línea` y una frase de por qué.
3. Qué no pudiste verificar (suites, navegador) — no lo inventes.
