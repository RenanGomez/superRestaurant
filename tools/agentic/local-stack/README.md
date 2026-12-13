# Stack visual local y desechable

Desde la raíz, con Node 24, dependencias ya instaladas, Chrome y PostgreSQL 17 local disponibles, compila previamente la API con el procedimiento del proyecto. Ejecuta `node tools/agentic/local-stack/stub-auth-smoke.mjs` y después `node tools/agentic/local-stack/start.mjs`. En otra consola ejecuta `node tools/agentic/local-stack/save-sessions.mjs`. Abre http://localhost:8082/app. Las sesiones se guardan en `apps/web/playwright/.auth/`.

Ctrl+C en la consola del stack cierra web, API, stub y PostgreSQL. `--keep` registra el proceso mediante `.harness/bin/open.ps1` mientras sigue ejecutándose; ciérralo igualmente con Ctrl+C. El estado temporal `stack.json` contiene tokens y URL de administrador **locales y desechables**: no compartirlo ni versionarlo. El certificado se crea en el almacén del usuario y se exporta para uso local; el stub acepta cualquier contraseña no vacía de los correos de fixture. No usar fuera de esta herramienta.

## CI

El stack rechaza `SR_TEST_DATABASE_URL` fuera de CI para impedir el uso de una base compartida. En GitHub Actions (`CI=true`) acepta la URL loopback que `LocalPostgres` revalida (host `127.0.0.1`, usuario `postgres`, base `postgres`, contraseña obligatoria) y crea ahí una base desechable nueva. El job `Playwright journeys (desktop)` de `.github/workflows/ci.yml` arranca el stack sobre el servicio `postgres:17`, siembra catálogo y turno con `seed-journeys.mjs`, guarda las sesiones con `PLAYWRIGHT_CHANNEL=chromium` y corre las 11 specs de J1–J7 y J9–J12. En Linux el certificado del stub se genera con `openssl`; en Windows sigue usando el almacén del usuario.
