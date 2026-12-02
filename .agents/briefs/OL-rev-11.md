# Brief OL-rev-11 — revisión (solo lectura) de OL-11

Nivel A. Revisa `git diff main...origin/harness/OL-11` (apps/api/src/database.ts y database.test.ts). Solo lectura; no modifiques archivos.

Criterios: modos local/selfhost usan TLS verify-full con la CA de `databaseCaCertPath` y `servername` = host esperado; error claro `DATABASE_CA_CERT_UNREADABLE` si falta/ilegible; modo hosted sin cambios de comportamiento; sin secretos en logs ni mensajes; pruebas cubren los tres modos y los errores.

Salida: lista P1/P2/P3 con archivo:línea, y última línea `VEREDICTO: APROBAR` o `VEREDICTO: CAMBIOS`. Marca NO VERIFICADO lo que no ejecutaste.
