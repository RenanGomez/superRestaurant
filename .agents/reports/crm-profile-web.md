# Informe: crm-profile-web
Estado: done
Archivos:
- Nuevo: `apps/web/src/lib/customer-segments.ts`
- Nuevo: `apps/web/src/app/app/customers/segments-action.ts`
- Nuevo: `apps/web/src/app/app/customers/customer-segments-panel.tsx`
- Editado: `apps/web/src/app/app/customers/page.tsx`
Resumen:
- Helpers puros (`lastDaysRange`, `segmentsQuery`, `SEGMENT_LABELS`, `buildSegmentsView`) y `readCustomerSegments` (GET Bearer, `no-store`, timeout 10s, `allowPhone: false` sin exponer teléfonos).
- Server action `loadCustomerSegmentsAction` con sesión, cookie de sucursal, `listMemberships`, `findMembership`, `authorizeBranch` y roles con importes (D9-1).
- Panel cliente con filtro en servidor, resumen `totalsBySegment`, tabla formateada, «Cargar más» por cursor sin duplicados, `aria-busy`, `role="alert"` con «Reintentar» y `min-h-11`.
- Integrado en `/app/customers` (30 días, zona de sucursal; nota para viewer/auditor; oculto para cashier/waiter).
Verificación (Node v24.19.0, pnpm 11.19.0):
- `pnpm --filter @super-restaurant/shared-types run build` -> exit 0
- `pnpm --filter @super-restaurant/web run lint` y `typecheck` -> exit 0 (`--max-warnings=0`)
