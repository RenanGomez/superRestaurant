Now the test chain in `package.json`:
## Estado
done — salud de sync derivada del estado runtime existente; sin API, columna ni tabla.
## Qué hice
- `sync-health.ts`: `buildSyncHealth` puro (follower > sin conexión > pendientes; fecha solo si existe; textos de `sync-ui`); `sync-health-card.tsx`: evento runtime + bridge, `role="status"`, `min-h-11` en la acción; `sync-health.test.ts`: 6 casos.
## Archivos tocados
- Nuevos `apps/web/src/lib/sync-health.ts`, `apps/web/src/lib/sync-health.test.ts`, `apps/web/src/components/sync-health-card.tsx`; `apps/web/package.json` (archivos en el `tsc` de `test` + línea `node --import ./test/proxy-esm-loader.mjs .test-dist/lib/sync-health.test.js`).
## Verificación
```
cmd /c "pnpm --config.verifyDepsBeforeRun=false --filter @super-restaurant/web run test" → EXIT=0 (sin el flag, pnpm aborta por purga de node_modules sin TTY)
node --import ./test/proxy-esm-loader.mjs .test-dist/lib/sync-health.test.js → ℹ tests 6 / ℹ pass 6 / ℹ fail 0
pnpm --filter @super-restaurant/web run typecheck → EXIT=0; pnpm --filter @super-restaurant/web run lint → EXIT=0
```
## Riesgos / dudas
- El brief pedía solo añadir la línea `node ...`; el segundo `tsc` de la cadena usa lista explícita de archivos, así que también añadí `sync-health.ts` y `sync-health.test.ts` ahí.
## Notas propuestas: ninguna.