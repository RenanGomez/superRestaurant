# M-42 — Causa raíz del “sin almacenamiento local” y cifrador de sobres para Hermes (2026-12-14)

## Síntoma

En el Huawei JNY-LX2 (Android 10, arm64) con el APK firmado de CI, la barra de
sincronización mostraba “En línea · sin almacenamiento local” (`storageAvailable =
false`) y el código instrumentado imprimía:

```
E ReactNativeJS: [sync] no se pudo abrir el almacén local: ENCRYPTION_UNAVAILABLE
```

## Qué NO era

El binario instalado sí incluye SQLCipher. Comprobado sobre el APK extraído del
dispositivo (`adb pull /data/app/.../base.apk`):

```
lib/arm64-v8a/libexpo-sqlite.so
  cipher_version        => offset 92148
  sqlcipher_extra_init  => offset 88513
  exsqlite3_key         => offset 92213
  cipher_migrate        => offset 166227
lib/arm64-v8a/libcrypto.so            4 978 952 bytes
```

También existe `expo.sqlite.useSQLCipher=true` en el `gradle.properties` que
genera `expo prebuild -p android` con el `app.json` actual. Por tanto el fallo no
es de empaquetado ni de `PRAGMA cipher_version`.

## Causa raíz

`createExpoEnvelopeCipher()` exigía `globalThis.crypto.subtle` para cifrar los
sobres por ámbito (`ADR-005 §4.2/§4.3`) y lanzaba
`ENCRYPTION_UNAVAILABLE("subtle")` si no existía. Hermes (React Native 0.86 /
Expo 57) no implementa WebCrypto: no hay `crypto.subtle` ni
`crypto.getRandomValues`. El runtime abría SQLCipher correctamente y fallaba
después al construir el cifrador de sobres; la base quedaba abierta y la app
seguía sin almacén local.

## Cambio

- `apps/mobile/src/offline/js-envelope-cipher.ts` (nuevo): cifrador equivalente
  con `@noble/ciphers` (AES-256-GCM) y `@noble/hashes` (HKDF-SHA256). Mismo
  formato exacto que WebCrypto:
  - clave: HKDF-SHA256(DEK, salt vacío, info `sr-scope-envelope-v1`) → 32 bytes
  - nonce de 12 bytes y ciphertext `AES-GCM(plaintext) || tag(16)`
  - AAD: `${restaurantId}|${branchId}|${deviceId}|${keyVersion}`
  - nonce inyectado con `expo-crypto.getRandomBytesAsync`.
- `createExpoEnvelopeCipher()` usa WebCrypto cuando existe (web, pruebas Node) y
  cae al cifrador JS cuando no (Hermes). Sigue fallando cerrado: nunca escribe
  texto plano.
- `openMobileSyncDatabase()` consulta `PRAGMA cipher_version` **antes** de
  `PRAGMA key` (orden documentado por Expo) y conserva el código
  `ENCRYPTION_UNAVAILABLE: cipher_version` si el binario no trae SQLCipher.
- `openMobileOfflineRuntime()` cierra la base si el cifrador o la sesión no se
  pueden construir, para no dejar un handle cacheado abierto.

## Verificación ejecutada

```
pnpm --filter @super-restaurant/mobile test
  → suite completa en verde; js-envelope-cipher 9/9
  (HKDF igual a WebCrypto; JS→WebCrypto y WebCrypto→JS; mismos bytes con el
  mismo IV; AAD alterado y tag alterado → STATE_CORRUPT; nonce corto →
  ENCRYPTION_UNAVAILABLE; UTF-8 no ASCII preservado)

node ../../node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
  → exit 0

node ../../node_modules/eslint/bin/eslint.js --max-warnings=0 --config ../../eslint.config.mjs index.ts src harness
  → exit 0
```

## Lo que falta para cerrar M-42 (no se marca verde)

Corrida en el teléfono real: instalar el APK de la rama
`feat/m42-offline-envelope-cipher`, confirmar que la barra deja de decir “sin
almacenamiento local”, activar modo avión, encolar 3 operaciones, reconectar y
verificar en el ledger del servidor que no hay duplicados. Esa corrida es la
puerta de la unidad; hasta entonces M-42 queda `in_progress`.
