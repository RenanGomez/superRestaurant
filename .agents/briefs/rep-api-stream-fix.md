# rep-api-stream-fix — StreamableFile y prueba HTTP (P1 de la revisión)
Agente: dsh · Nivel: B · Tiempo estimado: 25 min

## Objetivo
Que `GET /reports/branch-range/export?format=xlsx|pdf` devuelva los bytes reales por HTTP (no `{"type":"Buffer","data":[...]}`), con prueba que lo demuestre en el adaptador Express. Cierra el P1 y el P2 de `rep-review-api-formats.md`.

## Archivos (solo estos)
- Editable: `apps/api/src/reports.controller.ts`
- Editable: `apps/api/src/reports.range.test.ts`
- Nuevo: `apps/api/src/reports.export.http.test.ts` (solo si hace falta para la prueba HTTP; si lo creas, añádelo al script `test` de `apps/api/package.json`, que también es editable para esa única línea)

## Contexto exacto
Hoy `exportXlsx` y `exportPdf` hacen `return buffer` y fijan `Content-Type`/`Content-Disposition` con `response.setHeader`. Con `@Res({ passthrough: true })`, `ExpressAdapter.reply` trata el `Buffer` como objeto y ejecuta `response.json(buffer)` → cuerpo `{"type":"Buffer","data":[...]}` con `Content-Type` binario. El CSV se salva porque es `string`.

## Cambio exacto
1. En `reports.controller.ts`, las ramas `xlsx` y `pdf` devuelven `new StreamableFile(buffer, { type: <mime>, disposition: 'attachment; filename="<prefijo>_<sello>.ext"' })` (importa `StreamableFile` de `@nestjs/common`). El tipo de retorno pasa a `Promise<string | StreamableFile>`. Deja de fijar `Content-Type`/`Content-Disposition` a mano para esas dos ramas; el CSV sigue igual (`string` + `bom`).
2. Prueba que **falla con el código anterior**: en `reports.range.test.ts` o en el archivo nuevo, levanta la app Nest real (`NestFactory.create` con el controller y un doble de `ReportsService`, `await app.listen(0)`) y haz `fetch` a la ruta con un rango válido y el principal de prueba:
   - `xlsx`: `content-type` es el MIME de Excel y los primeros bytes son `PK` (`50 4B`), no `{`.
   - `pdf`: `content-type` es `application/pdf` y los primeros bytes son `%PDF-`.
   - formato desconocido: `400` con `code: "REPORT_EXPORT_FORMAT_REJECTED"`.
   Si el arranque HTTP real no es viable por la autenticación en este repo, dilo y deja al menos la aserción `instanceof StreamableFile` en el método del controller **más** la prueba de los magic bytes sobre el `Buffer` del serializador; no inventes una prueba que no ejecuta el adaptador.
3. P3 de `pdf.ts` (opcional, si te sobra tiempo y no toca su contrato): separa la portada del primer día y evita partir el encabezado de tabla de su primera fila. Si no lo haces, dilo en Notas.

## Hecho cuando
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/api run build
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
pnpm --filter @super-restaurant/api run test
```
Todo en 0; pega la salida real, incluida la línea de la prueba nueva.

## Reglas
- Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.
- No commitees, no hagas push. No toques la web ni `xlsx.ts`/`pdf.ts` salvo el P3 opcional.
- Si `pnpm` no resuelve, dilo y entrega el diff.

## Informe
`.agents/reports/rep-api-stream-fix.md`, máximo 15 líneas.
