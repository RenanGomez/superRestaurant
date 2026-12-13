# M-50 — Rate limiting en auth, pagos y caja (evidencia)

- Fecha: 2026-12-12. Unidad: W5/M-50 «Rate limiting en auth, pagos y caja» (nivel A, sólo verificación y cierre; no hubo cambio de código de producto).
- Gate del plan: «pruebas de límite + 429». Se cumple con la corrida real de abajo.

## Implementación verificada (ya en `main`)

- `apps/api/src/auth/authentication.ts:25-68` — `RateLimitStore` con ventana deslizante por clave, expiración, tope de claves (`capacity`) y barrido incremental; `consume` devuelve `Retry-After` en segundos.
- `apps/api/src/auth/authentication.ts:136-187` — `SupabaseAuthGuard`: tres cubetas separadas (sin credenciales por IP, fallos por IP, fallos por huella SHA-256 del token) y límite por actor verificado + handler para las mutaciones decoradas; rechazo genérico `429 {code:"RATE_LIMITED"}` con `Retry-After`. El token nunca se guarda en claro (huella truncada).
- `apps/api/src/config.ts:27-122` — `RateLimitPolicy` acotada (default 60 req/60 s, 10 000 claves, sin confiar en `X-Forwarded-For`); valores fuera de rango lanzan `ApiConfigurationError` en arranque.
- `apps/api/src/client-ip.ts` (probado en `client-ip.test.ts`) — solo `local` confía en `CF-Connecting-IP` y solo si el par TCP es loopback; una cabecera falsa desde otra IP no cambia la clave del límite.
- Decoradores `@RateLimited` en auth de acceso, capturas, clientes, consentimiento, entregas, menú, mesas, órdenes, y en **pagos y caja**: `apps/api/src/payments.controller.ts:31-49` (`cash-registers/open`, `payments/collect`, `payments/quote`, `cash-registers/close`) y `apps/api/src/operational-shifts.controller.ts:21` (`open`).

## Comando exacto

```powershell
# workdir: apps/api
node ..\..\node_modules\typescript\bin\tsc --project tsconfig.test.build.json
node .test-dist\config.test.js
node .test-dist\client-ip.test.js
node .test-dist\auth\authentication.test.js
```

## Resultado (2026-12-12)

| Archivo | Resultado |
|---|---|
| `config.test.js` | 12/12 pass, fail 0 |
| `client-ip.test.js` | 4/4 pass, fail 0 |
| `auth/authentication.test.js` | 25/25 pass, fail 0 |

Total **41/41 verdes**, exit 0. Casos que cubren el gate, entre otros:

- `financial mutations are limited per verified actor with a generic 429` (test 8).
- `payment and shift mutations advertise rate limits; reads do not` (test 22).
- `HTTP integration: the 61st collect attempt returns a generic 429 before the service` (test 23) — HTTP real: el intento 61 de `POST /payments/collect` responde 429 **antes** de entrar al servicio.
- `HTTP integration: shift opening is metered the same way` (test 25) — apertura de caja/turno con la misma cuota.
- `invalid tokens are limited per client IP and 429 exposes only retry timing` (test 12) — el 429 no filtra si el token existe.
- `a header-less flood never blocks a valid token` / `an invalid-token flood never blocks a valid token from the same address` (tests 15-16) — una inundación no bloquea a un cliente válido.
- `the failure window resets after the configured interval` y `the missing-credential window resets after the configured interval` (tests 18-19) — la ventana expira.
- `rate limiting never writes credentials or addresses to logs` (test 21) — sin secretos ni direcciones en logs.
- `rate limit policy rejects malformed or out-of-range values instead of guessing` (test 11) — configuración fail-closed.

## Límites conocidos

- El limitador es **en memoria del proceso**. Con varias réplicas del API la cuota es por réplica, no global; para despliegue multi-instancia haría falta un almacén compartido (Redis u otro). El MVP 1.0 local/hosted de una instancia no lo requiere y no bloquea la unidad. Queda anotado como deuda de escalado, no como verde de multi-réplica.
- La corrida usó el build de pruebas TypeScript con un doble del verificador de Auth; el 429 del intento 61 se ejerció por HTTP real contra una app Nest escuchando en loopback.
