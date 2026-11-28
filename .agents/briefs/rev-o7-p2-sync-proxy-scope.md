# Brief rev-o7-p2-sync-proxy-scope (revisión de par, solo lectura, escritor: dsh)

**No edites archivos. No hagas commit ni push.**

## Qué revisas

El diff de gemini en la rama `harness/o7-p2-sync-proxy-scope`:

```
git diff main...harness/o7-p2-sync-proxy-scope -- apps/web/src/app/api/sync/
```

Contrato: `.agents/briefs/o7-p2-sync-proxy-scope.md` y el comentario de cabecera de `sync-proxy.ts` (orden de rechazos).

## Criterios

1. **P1 — bypass**: ¿hay alguna ruta por la que un evento con `restaurantId`/`branchId` distintos al de la cookie siga llegando a `forward`? Piensa en: `events` presente pero vacío, evento sin esas claves, tipos no-string, `push` sin `events`, mayúsculas/espacios en los ids, objetos con prototipo raro, arrays anidados.
2. **P1 — orden y efecto**: el rechazo nuevo no debe ocurrir *después* de `forward` ni llamar a `authorize` de más (el orden documentado manda). Un rechazo no debe consumir sesión ni reenviar el cuerpo.
3. **P1 — regresión**: `pull`, `snapshot`, `devices` y los casos existentes (404, `Sec-Fetch-Site`, tamaño, content-type, JSON, scope del cuerpo) siguen igual.
4. **P2**: ¿la prueba podría fallar? ¿compara status y que `forward` no se llamó? ¿cubre el segundo evento del lote (no solo el primero)?
5. **P3**: comentarios que mienten, nombres, duplicación con `parseSyncScopeV1`.

## Salida (`.agents/reports/rev-o7-p2-sync-proxy-scope.md`, máximo 15 líneas)

```
VEREDICTO: APROBAR | RECHAZAR
P1 (<n>): <archivo:línea> — <qué> — <cómo corregirlo>
P2 (<n>): ...
P3 (<n>): ...
```
