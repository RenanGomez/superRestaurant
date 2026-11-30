# dash-web-today — Informe final
Estado: done

## Archivos tocados
- Nuevo: `apps/web/src/lib/dashboard-today.ts` (`buildTodayView`, `formatKitchenSeconds`, puro/determinista)
- Nuevo: `apps/web/src/app/app/dashboard-today.tsx` (bloque servidor «Hoy», `<SyncHealthCard>`, tarjetas/stock/cocina, error `role="alert"`)
- Editado: `apps/web/src/lib/reports.ts` (`readBranchDashboard` con GET no-store, Bearer, timeout 10 s, parser y eco de scope)
- Editado: `apps/web/src/app/app/page.tsx` (bloque «Hoy» para roles `reports.read`, `NoticeState` con enlace a Mesas si no; conserva `edit=1` y selector)
- Sin cambios: `apps/web/src/app/app/loading.tsx` (ya existía con `role="status"`)

## Verificación (salida real)
- `pnpm --filter @super-restaurant/shared-types run build` → exit 0 (`$ tsc --project tsconfig.build.json`)
- `pnpm --filter @super-restaurant/web run lint` → exit 0 (`$ eslint --max-warnings=0 --config ../../eslint.config.mjs src`)
- `pnpm --filter @super-restaurant/web run typecheck` → exit 0 (`$ tsc --noEmit --project tsconfig.json`)
