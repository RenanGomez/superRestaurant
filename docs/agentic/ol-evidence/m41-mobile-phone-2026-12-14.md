# M-41 — Login y operación del APK real en teléfono Android (2026-12-14)

## Dispositivo y build

- Teléfono: **Huawei JNY-LX2** (`WGSUT20604001082`), Android, depuración USB autorizada.
- APK: `ol-apk-spike-6` (run `49233199433`), firmado en CI, instalado con `adb install`.
- URL compilada: `https://dozen-infringement-vid-write.trycloudflare.com` (túnel de Cloudflare).
- Backend: stack local desechable (PostgreSQL 17 + Auth stub + API) + gateway `tools/agentic/local-stack/mobile-gateway.mjs` que une `/auth/v1` y `/api/v1` en un origen HTTP; cloudflared publica ese origen con TLS válido.

## Corrida

1. Login con `http-flow-manager@invalid.test` / `local-stack-only` → **OK**.
2. Selección de sucursal: «http-flow restaurant A / http-flow branch A» → **OK**.
3. Turno: «Sin turno abierto» → se sembró catálogo y turno con `seed-journeys.mjs` → «Turno E2E M-10» → **Entrar OK**.
4. Pantalla operativa: sucursal, turno, usuario y pestañas Mesas/Menú.
5. Peticiones reales por el túnel (ver `gateway.log`):
   - `POST /api/v1/access/branch/context` 200
   - `GET /api/v1/shifts/active` 200
   - `GET /api/v1/dining/layout` 200
   - `POST /api/v1/tables/board` 201

**M-41 queda verificado**: el APK firmado inicia sesión, elige sucursal y turno y opera contra un backend alcanzable por túnel HTTPS desde la red móvil.

## Hallazgo que bloquea M-42: sin almacenamiento local

La barra de sincronización dice: **«En línea · sin almacenamiento local · Sin pendientes · Última sincronización: sin confirmar»**.

`storageAvailable` es `false`: `openMobileOfflineRuntime()` no llega a `ready` y el código falla cerrado (ver `apps/mobile/src/ui/sync-banner.tsx` y `apps/mobile/src/offline/expo-offline.ts`). Consecuencia: la app no permite encolar operaciones offline, así que **el modo avión de M-42 no se puede probar todavía**.

Causas probables, en orden:

1. El APK de CI se genera con `expo prebuild` y `app.json` declara `useSQLCipher: true`, pero hay que confirmar que el binario final incluye SQLCipher (el propio módulo falla cerrado si `PRAGMA key` no está soportado).
2. La clave del dispositivo (`expo-secure-store` → DEK) puede fallar en este teléfono.
3. La inicialización del runtime puede estar lanzando y siendo silenciada por el `catch` de la barra.

Siguiente acción mínima: reproducir con un build de desarrollo (logs JS) o añadir telemetría local del motivo (`storage-unavailable` vs excepción) y corregir; después repetir el modo avión con 3 operaciones.

## Diagnóstico M-42 (instrumentado en el APK, 2026-12-14)

Con el APK instrumentado (`chore(mobile): registra el motivo cuando falla el almacen local`) y el teléfono conectado, logcat da la causa exacta:

```
E ReactNativeJS: [sync] no se pudo abrir el almacén local: ENCRYPTION_UNAVAILABLE
```

`ENCRYPTION_UNAVAILABLE` sale de `openMobileSyncDatabase` cuando `PRAGMA cipher_version` no devuelve una versión. Comprobaciones hechas:

- El APK **sí** incluye SQLCipher: `libexpo-sqlite.so` contiene `sqlcipher` y `PRAGMA key`.
- `app.json` declara `expo-sqlite` con `useSQLCipher: true`.
- Un `expo prebuild -p android` local genera `android/gradle.properties` con `expo.sqlite.useSQLCipher=true`.

Por tanto el fallo no es de empaquetado: la clave no queda activa en la conexión que consulta `cipher_version` (sospecha: pool/conexiones distintas en `expo-sqlite`, o el `PRAGMA key` no se aplica a la conexión de lectura). Siguiente acción: abrir la base con una sola conexión (o ejecutar `PRAGMA key` + `cipher_version` en la misma sentencia/ conexión), añadir prueba y repetir el modo avión.

## Evidencia

- `01-login-sucursal.png`, `02-turno.png`, `03-mesas-sin-almacenamiento.png`.
- `gateway.log` con las peticiones y códigos.
