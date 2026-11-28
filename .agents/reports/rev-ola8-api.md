VEREDICTO: RECHAZAR  
P1: En rutas con autorización de sucursal, un `42501` de `find_active_branch_membership` llega como 403: `MembershipAuthorizationService` captura el error y `items.service.ts` lo convierte en `authorization`.  
P2/P3: Falta probar mensajes parecidos a `INVENTORY_ACTOR_FORBIDDEN` y `averageMinor: undefined` explícito.  
EVIDENCIA:
```text
> rg -n 'authorization|ForbiddenException|unavailable' apps/api/src/inventory/items.controller.ts
102:        if (error.code === "authorization") throw new ForbiddenException({ code: "ACTION_NOT_AUTHORIZED" });
```
NO VERIFICADO: Las pruebas solicitadas requieren checkout y compilación con escrituras; el entorno es de solo lectura.  
NO VERIFICADO: No pude crear `.agents/reports/rev-ola8-api.md` por la misma restricción. El árbol quedó sin cambios.