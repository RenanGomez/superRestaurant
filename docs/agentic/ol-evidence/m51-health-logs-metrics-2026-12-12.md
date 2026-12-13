# M-51 · health, readiness, logs con correlationId y métricas (2026-12-12)

Unidad W5 (nivel B) del `PLAN_CIERRE_MVP_1.0.md`. No se modificó código de producto: la
instrumentación ya estaba en `main` (`apps/api/src/app-setup.ts`, `apps/api/src/health.controller.ts`)
y la prueba automatizada en `apps/api/src/operations/health.test.ts`. Esta corrida produce la
evidencia real del gate «curl + prueba automatizada».

## Implementación verificada (sin cambios)

- `configureApiApp()` instala: middleware de `x-correlation-id` (reusa un id válido `[A-Za-z0-9-]{8,64}`
  o genera UUID), log de acceso JSON (`correlationId`, `restaurantId`/`branchId`/`orderId` sólo si son
  UUID válidos, `method`, `statusCode`, `latencyMs`), `/health`, `/ready` y `/metrics`.
- `/ready` ejecuta `select 1` contra `DATABASE_CLIENT` con timeout propio de 2 s; responde 200
  `{"status":"ready"}` o 503 `{"status":"unavailable"}`.
- `/metrics` no existe (404) si falta `METRICS_TOKEN`; con token exige `Bearer` comparado con
  `timingSafeEqual` sobre SHA-256 y devuelve `{requests, errors, latencyMsTotal}` (401 sin él).
- Límite conocido: `/ready` sondea la base de datos, no el proveedor de Auth (ver deuda P3).

## Comandos y salida

### 1. Compilación de pruebas y suites de salud (workdir `apps/api`)

```
node ..\..\node_modules\typescript\bin\tsc --project tsconfig.test.build.json   -> exit 0
node .test-dist/app-setup.test.js
node .test-dist/operations/health.test.js
```

Salida TAP (exit 0 en ambos):

```
# app-setup.test.js
1..1
# tests 1
# pass 1
# fail 0

# operations/health.test.js
# Subtest: health, readiness and metrics report bounded operational information
ok 1 - health, readiness and metrics report bounded operational information
# Subtest: access log contains validated scope and correlation ID without query data
ok 2 - access log contains validated scope and correlation ID without query data
1..2
# tests 2
# pass 2
# fail 0
```

La suite cubre: id de correlación generado/reusado/descartado si es inválido, `/ready` 200 y 503
(error y timeout de 2 s medido), `/metrics` 404/401/200 con contadores, y el log de acceso con
`restaurantId`/`branchId`/`correlationId` sin el parámetro `secret`.

### 2. curl real contra la API viva con PostgreSQL 17 desechable

Harness temporal (no versionado): levantó `LocalPostgres` (initdb → start → bootstrap, limpieza
`stopped=true failed=false`) y una app Nest con `configureApiApp()` y un `Pool` real de `pg` como
`DATABASE_CLIENT`; ejecutó `curl.exe --noproxy *` contra `127.0.0.1`.

```
$ curl.exe http://127.0.0.1:60400/health
HTTP/1.1 200 OK
x-correlation-id: 50f3278c-45ab-4f72-86d0-cea1f24aebb8
{"status":"ok"}
{"correlationId":"50f3278c-45ab-4f72-86d0-cea1f24aebb8","method":"GET","statusCode":200,"latencyMs":4.94}

$ curl.exe http://127.0.0.1:60400/ready
HTTP/1.1 200 OK
{"status":"ready"}
{"correlationId":"1946931a-4ba6-45e6-9376-02429e749e51","method":"GET","statusCode":200,"latencyMs":34.57}

$ curl.exe http://127.0.0.1:60400/metrics            (sin METRICS_TOKEN)
HTTP/1.1 404 Not Found
{"status":"not found"}

$ curl.exe http://127.0.0.1:60400/metrics            (METRICS_TOKEN definido, sin cabecera)
HTTP/1.1 401 Unauthorized
{"status":"unauthorized"}

$ curl.exe -H "Authorization: Bearer m51-service-token" http://127.0.0.1:60400/metrics
HTTP/1.1 200 OK
{"requests":4,"errors":0,"latencyMsTotal":41.248999999999796}

$ curl.exe -H "x-correlation-id: m51-curl-request" \
    "http://127.0.0.1:60400/unknown?restaurantId=1e37ae13-8507-484c-969f-2176f77b7000&branchId=23723e10-c0bf-49fd-9363-4f0e2c60e955&secret=hidden"
HTTP/1.1 404 Not Found
log: {"correlationId":"m51-curl-request","restaurantId":"1e37ae13-8507-484c-969f-2176f77b7000","branchId":"23723e10-c0bf-49fd-9363-4f0e2c60e955","method":"GET","statusCode":404,"latencyMs":1.69}
```

Observaciones verificadas:

- `/ready` respondió 200 tras un `SELECT 1` real sobre PostgreSQL 17 (no un stub).
- El id de correlación enviado por el cliente se respeta y viaja en la respuesta y en el log.
- El log de acceso no contiene el valor de `secret`; sólo scope validado como UUID.
- El cuerpo 404 por defecto de Nest repite la URL pedida (incluidos los query params que envió el
  propio cliente); no filtra secretos del servidor, se registra como comportamiento conocido.

## Resultado

- Gate «curl + prueba automatizada»: **cumplido** (2 archivos de prueba, 3/3 pruebas verdes; 6/6 curl reales).
- M-51 pasa a `done`. Sin cambios de producto, sin migración, sin credenciales, sin push.
- Revisión independiente: no hubo segunda sesión DeepSeek en esta iteración (unidad de verificación
  sin cambio de código); queda como deuda de revisión cruzada, igual que en M-20/M-21/M-24/M-50.
