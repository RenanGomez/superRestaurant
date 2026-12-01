PENDIENTE DE CI

# OL-S5 — APK firmado en CI (spike con keystore efímero)

- Fecha: 2026-12-01
- Nivel: B (spike reversible). Motor: dsh, effort medium.
- Workflow: `.github/workflows/ol-apk-spike.yml` (`workflow_dispatch`, `permissions: contents: read`, `timeout-minutes: 40`).
- **Veredicto: SIGUE.** Run 46760629358 (rama harness/OL-S5c): APK release firmado con keystore efímero, package `com.superrestaurant.mobile`, versionCode 1, versionName 0.0.0, 43 096 218 bytes (~41 MB), ~19 min de job. Para OL-41: declarar `babel-preset-expo` como devDependency en `apps/mobile` (aquí se añade en el job) y compilar antes las dependencias workspace (`pnpm --filter "@super-restaurant/mobile^..." build`); sustituir el keystore efímero por los secretos `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

## Versión exacta usada

- Node.js `24.19.0`, pnpm `11.19.0`, JDK `17` (Temurin) — mismos valores que `.github/workflows/ci.yml`.
- Acciones: `actions/checkout@v7`, `pnpm/action-setup@v6`, `actions/setup-node@v7`, `actions/setup-java@v4`, `actions/upload-artifact@v4`.
- App: `expo 57.0.21`, `react-native 0.86.3`, `android.package = com.superrestaurant.mobile` (de `apps/mobile/app.json`).
- Runner: `ubuntu-latest` (Android SDK de la imagen; no se instala NDK ni SDK aparte).

## Comandos ejecutados (local, solo lectura/validación)

```bash
python -c "import yaml; d=yaml.safe_load(open('.github/workflows/ol-apk-spike.yml',encoding='utf-8')); ..."
```

Salida real:

```text
YAML OK
keys: ['True', 'concurrency', 'env', 'jobs', 'name', 'permissions']
jobs: ['build-apk']
steps: 13
timeout: 40
```

Parseo shell de cada bloque `run` (`bash -n`) extraído con Python:

```text
OK step4.sh   # Install dependencies
OK step5.sh   # Add babel-preset-expo to mobile workspace (spike workaround)
OK step6.sh   # Build mobile workspace dependencies
OK step7.sh   # Generate ephemeral release keystore
OK step8.sh   # Generate native Android project
OK step9.sh   # Configure release signing in generated project
OK step10.sh   # Build release APK
OK step11.sh   # Inspect APK with aapt
```

Búsqueda de secretos literales en el workflow:

```text
no literal secrets found
```

Notas de validación: no hay `node_modules` en el worktree, no existe `actionlint`, y no se instaló nada. Se usó el parser YAML real **PyYAML 6.0.3** ya presente en el Python del sistema (`python -c "import yaml; ..."`). El bloque `gradle` del paso de firma se verificó imprimiendo el string decodificado (indentación correcta: `android { ... }` sin sangría residual).

## Qué hace el workflow

1. checkout, pnpm 11.19.0, Node 24.19.0 con caché pnpm, JDK 17.
2. `pnpm install --frozen-lockfile`.
3. **Workaround OL-S5c**: `pnpm --filter @super-restaurant/mobile add --save-dev --save-exact babel-preset-expo@57.0.11 --ignore-scripts`. El run `46747977226` falló en `:app:createBundleReleaseJsAndAssets` con `Cannot find module 'babel-preset-expo'` porque bajo el layout estricto de pnpm Metro no resuelve la dependencia transitiva (ni siquiera con hoisting en `OL-S5b`). Este paso enlaza `babel-preset-expo@57.0.11` (versión exacta declarada por `expo@57.0.21` en `pnpm-lock.yaml`) solo dentro del runner efímero, sin modificar el repositorio.
4. **Compilación de dependencias workspace (OL-S5c, 2.ª ronda)**: `pnpm --filter "@super-restaurant/mobile^..." build`. El run `46755355192` avanzó en Metro tras el paso anterior pero falló al resolver `@super-restaurant/shared-types` desde `apps/mobile/src/ui/app.tsx` porque los paquetes del workspace (`@super-restaurant/shared-types`, `@super-restaurant/sync-engine`) exportan `./dist/index.js` y `dist/` no existe tras `pnpm install`. El filtro `"@super-restaurant/mobile^..."` compila en orden topológico todas las dependencias workspace de `@super-restaurant/mobile` (`@super-restaurant/config`, `@super-restaurant/shared-types`, `@super-restaurant/sync-engine`) sin ejecutar el build de `mobile`, antes de `expo prebuild` y Gradle.
5. Genera keystore efímero JKS en `$RUNNER_TEMP` con `keytool -genkeypair` (RSA 2048, validez 1 día). Contraseñas de `openssl rand -base64 24`, enmascaradas con `::add-mask::` y exportadas solo a `$GITHUB_ENV`.
6. `pnpm --filter @super-restaurant/mobile exec expo prebuild -p android --no-install --clean`.
7. Añade un bloque `android { signingConfigs.release ... }` al final de `apps/mobile/android/app/build.gradle` **generado** (no se edita nada del repo).
8. `./gradlew assembleRelease --no-daemon --stacktrace`.
9. `aapt dump badging` (build-tools del SDK de la imagen) imprime `package:` (applicationId, versionCode, versionName), `sdkVersion:` y `targetSdkVersion:`.
10. `actions/upload-artifact`: `app-release.apk`, retención 3 días, `if-no-files-found: error`.
11. Variables `EXPO_PUBLIC_*` de prueba a nivel job (`https://localhost:8444/` y `sb_publishable_ol_spike_test_only`); el APK no se conecta a nada.

## NO VERIFICADO

- Que el workflow compile y produzca el APK: NO VERIFICADO (no se ejecutó CI; lo lanza el orquestador con `gh workflow run`).
- Salida real de `aapt dump badging`, tamaño del APK y firma: NO VERIFICADO (requiere el run).
- Disponibilidad de NDK/CMake compatible en `ubuntu-latest` para RN 0.86 primero intento: NO VERIFICADO (la imagen los trae y gradle puede descargar el NDK con licencias aceptadas; el run real lo confirma).

## Handoff a OL-41 (`.github/workflows/mobile-apk.yml`)

El punto de cambio es el paso **«Generate ephemeral release keystore»** y las variables que ese paso escribe en `$GITHUB_ENV`. Para OL-41:

- Sustituir la generación por `echo "$ANDROID_KEYSTORE_B64" | base64 -d > "$RUNNER_TEMP/release.keystore"` leyendo el secreto `ANDROID_KEYSTORE_B64`.
- Tomar `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` y `ANDROID_KEY_PASSWORD` de `${{ secrets.* }}` en lugar de `openssl rand`.
- Añadir una guarda al inicio: si falta cualquiera de los cuatro secretos, `exit 1` con mensaje claro (nunca firmar con debug).
- Declarar `babel-preset-expo` (versión `57.0.11`, alineada con `expo@57.0.21`) como `devDependency` explícita en `apps/mobile/package.json` (actualizando `pnpm-lock.yaml`) y retirar el paso temporal `Add babel-preset-expo to mobile workspace (spike workaround)` del workflow.
- Incluir obligatoriamente el paso `pnpm --filter "@super-restaurant/mobile^..." build` antes de `expo prebuild` y `./gradlew assembleRelease` para compilar las dependencias del workspace (`@super-restaurant/shared-types`, `@super-restaurant/sync-engine`, `@super-restaurant/config`) y generar sus `dist/` antes de que Metro resuelva los `exports`.
- Mantener el resto (prebuild, parche de firma en `android/` generado, `assembleRelease`, `aapt`, upload) tal cual; `versionCode` debe venir del número de build.
- No se usaron ni tocaron secretos de GitHub, ni el keystore real, ni `apps/mobile/**`, ni otros workflows.
