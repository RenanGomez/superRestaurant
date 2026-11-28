Estado: implementado; criterio de á pendiente por incompatibilidad con el texto solicitado.
Cambios: mensaje UTF-8, LF y pruebas de cabecera y fechas; sin cambios de lógica.
Verificación (apps/api):
```text
node .test-dist/reports.export.test.js
# tests 4
# pass 4
# fail 0
```
Compilación de tests, typecheck y lint: exit 0; diff --check: exit 0.
Bytes con node -e: `105,109,112 0 0`; el mensaje pedido usa í/ó, no á. El comando exacto con --input-type=module falla: `ReferenceError: require is not defined in ES module scope`.
CodeGraph no disponible; sin commit, push ni Supabase.
