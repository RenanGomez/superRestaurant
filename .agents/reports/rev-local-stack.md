VEREDICTO: CORREGIR

Nota: `git rev-list --count a92d5442..d4de4d00` = 1; el diff adjunto omite a92d5442 (base del stack). Para el checklist leí start.mjs/tls.mjs/stub-auth.mjs en d4de4d00 (dentro del PR #196). OK: start.mjs:11 rechaza SR_TEST_DATABASE_URL, seed falla cerrado sin ids/tokens y stub-auth solo se importa desde tools/.
P2 tools/agentic/local-stack/seed-segments.mjs:309-321 — toma `adminUrl`/`apiBaseUrl` del `--stack` sin exigir loopback y escribe clientes/órdenes/pagos como superusuario; contradice «Nunca contra un entorno remoto». Añadir allowlist como start.mjs:11.
P3 tools/agentic/local-stack/start.mjs:54 — imprime por stdout el estado con `adminUrl` (credenciales) y tokens manager/auditor, fuera de stack.json 0600.
P3 save-sessions.mjs:21 — `isVisible()` no espera: si «Elige tu sucursal» aún no montó, guarda la sesión sin confirmar sucursal; y stub-auth.mjs:32 (sin `refresh.delete`) deja refresh tokens sin rotar ni revocar en logout (línea 22).
P3 customers-segments.spec.ts:174-186 — el `catch` reintenta cualquier fallo (no solo 429): puede enmascarar fallos intermitentes y 3×(25s+40s)+40s agota el timeout de 240s (156).
P3 customers-segments.spec.ts:166,230 — el 200 falso de `*/api/sync/devices` oculta el 403 de fixtures; aceptable para este pase, pero conviene sembrar `sync_devices` en el stack.
P3 customers-segments.spec.ts:199-202 — «Sin actividad segmentable» no se prueba en positivo (solo count 0); con `--fillers<1002` el caso undetermined falla en vez de saltarse.
P3 tls.mjs:12 — reutiliza el pfx solo por `validTo`; no reverifica que el SAN cubra 127.0.0.1 antes de reusarlo.

Verificación:
```
$ git rev-list --count a92d5442..d4de4d00
1
$ git grep -n -e "const client = new pg.Client" -e "console.log(JSON.stringify(state" d4de4d00 -- tools/agentic/local-stack
d4de4d00:tools/agentic/local-stack/seed-segments.mjs:321:  const client = new pg.Client({ connectionString: adminUrl });
d4de4d00:tools/agentic/local-stack/start.mjs:54:  console.log(JSON.stringify(state, null, 2));
```