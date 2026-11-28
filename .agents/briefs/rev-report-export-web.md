# Brief rev-report-export-web (revisión de par, solo lectura, escritor: dsh)

**No edites archivos. No hagas commit ni push.**

## Qué revisas

El diff de gemini en la rama `harness/report-export-web`:

```
git diff main...harness/report-export-web
```

Contrato: `.agents/briefs/report-export-web.md` y `docs/plans/plan-2026-11-28-ola7-exportaciones.md` §2.3.

## Criterios

1. **P1 — fuga de credenciales o de origen**: ¿el route handler pone el `accessToken` o la URL del API en el HTML, en la URL de descarga, en logs o en el cuerpo de un error? ¿El navegador llama al API directamente? El token debe quedarse en el servidor.
2. **P1 — scope**: ¿el `branchId`/`restaurantId` sale de la cookie (`parseBranchPreference`) o de la query? De la query sería un salto de tenant. ¿Sin sesión devuelve 401 sin revelar rutas internas?
3. **P1 — dinero en el cliente**: ¿hay `toFixed`, `toLocaleString`, divisiones o cualquier cálculo de importes en el botón, el helper o la página? No debe haber ninguno.
4. **P1 — descarga**: ¿el `Content-Disposition` del API se reenvía tal cual? ¿Se revoca el `URL.createObjectURL`? ¿El botón se deshabilita mientras descarga y no dispara dos descargas?
5. **P1 — accesibilidad/UX**: `min-h-11`, etiqueta accesible, error en `role="alert"`, sin `alert/confirm/prompt`.
6. **P2**: el helper podría pasar con la lógica invertida; pruebas que no podrían fallar; textos en inglés.
7. **P3**: estilo, duplicación con `apps/web/src/lib/reports.ts`.

## Salida (`.agents/reports/rev-report-export-web.md`, máximo 15 líneas)

```
VEREDICTO: APROBAR | RECHAZAR
P1 (<n>): <archivo:línea> — <qué> — <cómo corregirlo>
P2 (<n>): ...
P3 (<n>): ...
```
