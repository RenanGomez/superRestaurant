PENDIENTE DE CI

# OL-S5 — APK firmado en CI (spike con keystore efímero)

- Fecha: 2026-12-01
- Nivel: B (spike reversible). Motor: dsh, effort medium.
- Workflow: `.github/workflows/ol-apk-spike.yml` (`workflow_dispatch`, `permissions: contents: read`, `timeout-minutes: 40`).
- El veredicto definitivo `SIGUE` / `PLAN B` lo completa el orquestador tras ejecutar el workflow real con `gh workflow run`. Aquí no se ejecutó CI ni se construyó ningún APK.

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
steps: 11
timeout: 40
```

Parseo shell de cada bloque `run` (`bash -n`) extraído con Python:

```text
OK step4.sh   # Install dependencies
OK step5.sh   # Generate ephemeral release keystore
OK step6.sh   # Generate native Android project
OK step7.sh   # Configure release signing in generated project
OK step8.sh   # Build release APK
OK step9.sh   # Inspect APK with aapt
```

Búsqueda de secretos literales en el workflow:

```text
no literal secrets found
```

Notas de validación: no hay `node_modules` en el worktree, no existe `actionlint`, y no se instaló nada. Se usó el parser YAML real **PyYAML 6.0.3** ya presente en el Python del sistema (`python -c "import yaml; ..."`). El bloque `gradle` del paso de firma se verificó imprimiendo el string decodificado (indentación correcta: `android { ... }` sin sangría residual).

## Qué hace el workflow

1. checkout, pnpm 11.19.0, Node 24.19.0 con caché pnpm, JDK 17.
2. `pnpm install --frozen-lockfile --public-hoist-pattern '*babel-preset-expo*'` (ver hallazgo OL-S5b abajo).
3. Genera keystore efímero JKS en `$RUNNER_TEMP` con `keytool -genkeypair` (RSA 2048, validez 1 día). Contraseñas de `openssl rand -base64 24`, enmascaradas con `::add-mask::` y exportadas solo a `$GITHUB_ENV`.
4. `pnpm --filter @super-restaurant/mobile exec expo prebuild -p android --no-install --clean`.
5. Añade un bloque `android { signingConfigs.release ... }` al final de `apps/mobile/android/app/build.gradle` **generado** (no se edita nada del repo).
6. `./gradlew assembleRelease --no-daemon --stacktrace`.
7. `aapt dump badging` (build-tools del SDK de la imagen) imprime `package:` (applicationId, versionCode, versionName), `sdkVersion:` y `targetSdkVersion:`.
8. `actions/upload-artifact`: `app-release.apk`, retención 3 días, `if-no-files-found: error`.
9. Variables `EXPO_PUBLIC_*` de prueba a nivel job (`https://localhost:8444/` y `sb_publishable_ol_spike_test_only`); el APK no se conecta a nada.

## Hallazgo de CI — OL-S5b (run `46737214927`)

- **Fallo observado:** en el run `46737214927`, `expo prebuild` y la configuración de Gradle pasaron, pero `:app:createBundleReleaseJsAndAssets` falló con:
  `Failed to construct transformer: Error: Cannot find module 'babel-preset-expo'`.
- **Causa raíz:** layout estricto de pnpm. `apps/mobile/babel.config.js` carga el preset `"babel-preset-expo"`, pero `babel-preset-expo` solo existe como dependencia transitiva de `expo` (no está declarada en `apps/mobile/package.json`), así que `@babel/core` no puede resolverlo al subir por `apps/mobile/node_modules` y `node_modules` raíz cuando Gradle invoca Metro.
- **Decisión para el spike:** pasar `--public-hoist-pattern '*babel-preset-expo*'` directamente a `pnpm install --frozen-lockfile` dentro del job.
  - Es el cambio mínimo que expone `babel-preset-expo` en `node_modules/` raíz sin relajar todo el layout (`node-linker=hoisted`) ni hacer hoisting de todos los paquetes `*expo*`.
  - Es compatible con `pnpm 11.19.0` (verificado con `pnpm install --help`), donde `.npmrc` ya no es el archivo preferido frente a `pnpm-workspace.yaml` para opciones de pnpm, y evita modificar archivos rastreados del repo en el runner.
  - No toca `apps/mobile/**` ni `pnpm-lock.yaml` (`--frozen-lockfile` permanece activo).
- **Validación local tras el ajuste (PyYAML + Git Bash `bash -n`):**
  ```text
  YAML OK
  keys: ['True', 'concurrency', 'env', 'jobs', 'name', 'permissions']
  jobs: ['build-apk']
  steps: 11
  timeout: 40
  OK step[4] Install dependencies -> pnpm install --frozen-lockfile --public-hoist-pattern '*babel-preset-expo*'
  OK step[5] Generate ephemeral release keystore -> set -euo pipefail
  OK step[6] Generate native Android project -> pnpm --filter @super-restaurant/mobile exec expo prebuild -p android --no-install --clean
  OK step[7] Configure release signing in generated project -> set -euo pipefail
  OK step[8] Build release APK -> set -euo pipefail
  OK step[9] Inspect APK with aapt -> set -euo pipefail
  secrets scan: no literal secrets found
  ```

## NO VERIFICADO

- Que el workflow compile y produzca el APK tras el hoisting de `babel-preset-expo`: NO VERIFICADO (no se ejecutó CI; lo lanza el orquestador con `gh workflow run`).
- Salida real de `aapt dump badging`, tamaño del APK y firma: NO VERIFICADO (requiere el run).
- Disponibilidad de NDK/CMake compatible en `ubuntu-latest` para RN 0.86 primero intento: NO VERIFICADO (la imagen los trae y gradle puede descargar el NDK con licencias aceptadas; el run real lo confirma).

## Handoff a OL-41 (`.github/workflows/mobile-apk.yml`)

El punto de cambio es el paso **«Generate ephemeral release keystore»** y las variables que ese paso escribe en `$GITHUB_ENV`. Para OL-41:

- Resolver de forma permanente el hallazgo de `OL-S5b`: declarar `babel-preset-expo` como `devDependency` directa en `apps/mobile/package.json` (preferido para mantener el layout estricto de pnpm) o conservar `--public-hoist-pattern '*babel-preset-expo*'` en el `pnpm install` de `.github/workflows/mobile-apk.yml`.
- Sustituir la generación por `echo "$ANDROID_KEYSTORE_B64" | base64 -d > "$RUNNER_TEMP/release.keystore"` leyendo el secreto `ANDROID_KEYSTORE_B64`.
- Tomar `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` y `ANDROID_KEY_PASSWORD` de `${{ secrets.* }}` en lugar de `openssl rand`.
- Añadir una guarda al inicio: si falta cualquiera de los cuatro secretos, `exit 1` con mensaje claro (nunca firmar con debug).
- Mantener el resto (prebuild, parche de firma en `android/` generado, `assembleRelease`, `aapt`, upload) tal cual; `versionCode` debe venir del número de build.
- No se usaron ni tocaron secretos de GitHub, ni el keystore real, ni `apps/mobile/**`, ni otros workflows.
