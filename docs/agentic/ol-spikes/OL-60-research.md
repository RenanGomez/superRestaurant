SIGUE

# OL-60-research — Versiones, hashes y licencias de los binarios de terceros

- **Fecha de investigación**: 2026-12-01 (corte de madurez ≥ 2 semanas: publicado el **2026-11-17** o antes)
- **Alcance**: Documentación de fuentes oficiales para `tools/release/third-party.lock.json` (OL-60), requisitos de Windows Sandbox (OL-80) y versiones de toolchain Android para Expo 57 / RN 0.86 (OL-S5 / OL-41). No se descargó, instaló ni ejecutó ningún binario.

## Resumen ejecutivo

1. **Veredicto `SIGUE`**: los 5 binarios de runtime para `third-party.lock.json` (Node `24.19.0`, PostgreSQL `17.12-1`, GoTrue `v2.198.0` compilado con Go `1.27.4`, Caddy `v2.11.9`, `cloudflared` `2026.11.1`) más Inno Setup `6.7.4` tienen fuentes oficiales estables con ≥ 2 semanas y licencias permisivas (`MIT`, `PostgreSQL`, `Apache-2.0`, `BSD-3-Clause`, `LicenseRef-Inno-Setup`).
2. **Hallazgos de integridad**: EDB **sí publica** `.sha256` oficiales (`17.12-1` y `17.12-2`); Caddy publica **SHA-512** en `checksums.txt` (128 hex) y **SHA-256** en el `digest` oficial de GitHub Releases; Inno Setup firma su SHA-256 en `.issig`; `supabase/auth` no publica binario Windows (se compila con `go 1.27.4`).
3. **Atribución y términos**: ningún binario redistribuido usa copyleft fuerte; el instalador debe incluir `THIRD_PARTY_LICENSES.txt` con avisos `MIT`/`Apache-2.0`/`PostgreSQL`/`BSD-3-Clause` y depurar extras del zip EDB (p. ej. `pgAdmin 4`).
4. **Dos puntos legales/comerciales a respetar**: Cloudflare ToS §2.2.1 prohíbe revender túneles o crear cuentas por terceros (cada restaurante debe usar su propia cuenta Cloudflare, como exige OL-53), y JR Software solicita compra de licencia comercial de Inno Setup pese a que `license.txt` permite uso comercial gratuito.
5. **Pruebas y Android**: Windows 10 Pro `10.0.19045` cumple requisitos de Windows Sandbox (solo activar virtualización y la característica); `apps/mobile` (`expo@57.0.21` / `react-native@0.86.3`) exige **Temurin JDK 17** (`17.0.21+9`), Android SDK Platform **`36`**, Build-Tools **`36.0.0`** y NDK **`27.1.12297006`**.

## Tabla resumen

| Componente | Versión | URL oficial de descarga | SHA-256 | Licencia (SPDX) | ¿Atribución / copyleft que afecte redistribuir en un instalador? | ¿≥ 2 semanas publicada? | Fuente oficial |
|---|---|---|---|---|---|---|---|
| **1. Node.js** (fijada en repo; alt. 24.x LTS: `24.22.3`) | `24.19.0` (alt.: `24.22.3`) | `https://nodejs.org/dist/v24.19.0/node-v24.19.0-win-x64.zip` | `57f71ab3652e797d84acddc79c81cc9ff1c6ddb2a1974cdb83f00fee9bff4c73` | `MIT` | Sin copyleft. Conservar archivo `LICENSE` (incluye avisos de V8/OpenSSL/libuv/ICU). | Sí (`2026-08-03`, ~4 meses; `24.22.3`: `2026-11-10`, 21 d) | [SHASUMS256.txt](https://nodejs.org/dist/v24.19.0/SHASUMS256.txt), [index.json](https://nodejs.org/dist/index.json), [LICENSE](https://raw.githubusercontent.com/nodejs/node/v24.19.0/LICENSE) |
| **2. PostgreSQL 17** (EDB portable win-x64; alt. build `-2`: `2026-11-19`) | `17.12-1` (build `-2` < 2 sem.) | `https://get.enterprisedb.com/postgresql/postgresql-17.12-1-windows-x64-binaries.zip` | `a2cd8a774389347b70be7748ac4a37ef43cb6ee539c5fc3e85ae264b15e4a04c` | `PostgreSQL` | Sin copyleft fuerte en el motor. Conservar PostgreSQL License y revisar/recortar extras del zip EDB (DLLs `LGPL-2.1` dinámicas y `pgAdmin 4`). | Sí (`2026-11-12`, 19 d; `17.12-2`: `2026-11-19`, 12 d) | [EDB binaries](https://www.enterprisedb.com/download-postgresql-binaries), [17.12-1.sha256](https://get.enterprisedb.com/postgresql/postgresql-17.12-1-windows-x64-binaries.zip.sha256), [Licence](https://www.postgresql.org/about/licence/) |
| **3a. Supabase Auth (GoTrue)** | `v2.198.0` (solo fuente; `v2.199.0` < 2 sem.) | `https://github.com/supabase/auth/archive/refs/tags/v2.198.0.tar.gz` *(sin binario Windows)* | No publicado *(compilar `auth.exe` en CI)* | `MIT` | Sin copyleft en GoTrue. Conservar `LICENSE` MIT y auditar dependencias Go enlazadas estáticamente. | Sí (`2026-11-16`, 15 d) | [Release v2.198.0](https://github.com/supabase/auth/releases/tag/v2.198.0), [go.mod](https://raw.githubusercontent.com/supabase/auth/v2.198.0/go.mod), [LICENSE](https://raw.githubusercontent.com/supabase/auth/v2.198.0/LICENSE) |
| **3b. Go** *(toolchain CI para GoTrue `v2.198.0`)* | `1.27.4` | `https://go.dev/dl/go1.27.4.windows-amd64.zip` | `178ab98950ac69ab25069307dc6ade79f3816e414cce95b4da166a115cde1e7e` | `BSD-3-Clause` | No se redistribuye el toolchain; incluir aviso `BSD-3-Clause` de Go para el runtime enlazado en `auth.exe`. | Sí (`2026-11-10`, 21 d) | [go.dev/dl JSON](https://go.dev/dl/?mode=json), [Release History](https://go.dev/doc/devel/release), [LICENSE](https://raw.githubusercontent.com/golang/go/go1.27.4/LICENSE) |
| **4. Caddy** | `v2.11.9` | `https://github.com/caddyserver/caddy/releases/download/v2.11.9/caddy_2.11.9_windows_amd64.zip` | `ad93112d335ee687100c4c9f11bced16ca590377976b7fe7883882b9e797e472` *(GitHub digest; `checksums.txt` usa SHA-512)* | `Apache-2.0` | Sin copyleft. Incluir `LICENSE` Apache-2.0 y no usar marcas Caddy como patrocinio. | Sí (`2026-11-05`, 26 d) | [Release v2.11.9](https://github.com/caddyserver/caddy/releases/tag/v2.11.9), [checksums.txt](https://github.com/caddyserver/caddy/releases/download/v2.11.9/caddy_2.11.9_checksums.txt), [LICENSE](https://raw.githubusercontent.com/caddyserver/caddy/v2.11.9/LICENSE) |
| **5. cloudflared** | `2026.11.1` *(alt.: `2026.11.0`; `2026.11.2` < 2 sem.)* | `https://github.com/cloudflare/cloudflared/releases/download/2026.11.1/cloudflared-windows-amd64.exe` | `341deda3db5ec498a0482254d6c38c0b7cf01a30c37bb5dd95d2216d08955e35` | `Apache-2.0` | Binario Apache-2.0 redistribuible con `LICENSE`; **Cloudflare ToS §2.2.1** prohíbe revender el servicio o crear cuentas por terceros (cada restaurante usa su cuenta). | Sí (`2026-11-17`, 14 d) | [Release 2026.11.1](https://github.com/cloudflare/cloudflared/releases/tag/2026.11.1), [LICENSE](https://raw.githubusercontent.com/cloudflare/cloudflared/2026.11.1/LICENSE), [Cloudflare Terms](https://www.cloudflare.com/terms/) |
| **6. Inno Setup** *(CI; rama 6.x; alt. 7.x: `7.1.1`)* | `6.7.4` | `https://github.com/jrsoftware/issrc/releases/download/is-6_7_4/innosetup-6.7.4.exe` | `a549929319f9120716677c685535ca4671e4b937b5fdc87e2585f32d8eb30e8c` *(en `.issig`)* | `LicenseRef-Inno-Setup` | Sin copyleft; `license.txt` permite uso comercial y redistribución del `setup.exe` generado conservando avisos binarios. **Nota**: JR Software solicita compra de licencia comercial en su web. | Sí (`2026-10-28`, 34 d) | [Release is-6_7_4](https://github.com/jrsoftware/issrc/releases/tag/is-6_7_4), [.issig](https://github.com/jrsoftware/issrc/releases/download/is-6_7_4/innosetup-6.7.4.exe.issig), [license.txt](https://raw.githubusercontent.com/jrsoftware/issrc/is-6_7_4/license.txt), [Purchase](https://jrsoftware.org/inno-setup/purchase) |
| **7. Windows Sandbox** *(entorno de prueba OL-80)* | Integrado en Windows 10 Pro `10.0.19045` (22H2) | No aplica *(característica opcional de Windows)* | No aplica | Licencia SO Windows (propietaria) | No se redistribuye; solo para QA local del instalador en Windows 10/11 Pro/Enterprise/Education. | Sí (desde Win10 1903) | [Overview](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-overview), [Install](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-install) |
| **8. Android Toolchain** *(CI para `expo@57.0.21` / RN `0.86.3`)* | Temurin JDK `17.0.21+9` · SDK Platform `36` · Build-Tools `36.0.0` · NDK `27.1.12297006` | Solo versiones *(CI: `actions/setup-java` Temurin 17 + `sdkmanager`)* | No aplica *(solo versiones; JDK `17.0.21+9` ref. Adoptium API)* | `GPL-2.0-with-classpath-exception` (Temurin) · Propietaria Google (Android SDK) | No se redistribuye en el instalador Windows ni en el APK; uso exclusivo en CI para compilar el APK. | Sí (`17.0.21+9`: `2026-10-22`, 40 d; `17.0.21.1+2`: `2026-11-18`, 13 d) | [Adoptium API v3](https://api.adoptium.net/v3/assets/feature_releases/17/ga?architecture=x64&heap_size=normal&image_type=jdk&jvm_impl=hotspot&os=windows&page_size=5&project=jdk&vendor=eclipse), [RN 0.86.3 libs.versions.toml](https://raw.githubusercontent.com/facebook/react-native/v0.86.3/packages/react-native/gradle/libs.versions.toml), [Expo SDK 57 build-properties](https://docs.expo.dev/versions/v57.0.0/sdk/build-properties/) |

---

## 1. Node.js 24.x LTS portable (win-x64)

- **Versión fijada por el repositorio** (`package.json` → `engines.node`): **`24.19.0`** (LTS «Krypton»), publicada el **2026-08-03** (≥ 2 semanas: ~4 meses). Sigue disponible en `nodejs.org/dist/v24.19.0/`.
- **URL oficial de descarga**: `https://nodejs.org/dist/v24.19.0/node-v24.19.0-win-x64.zip`
- **SHA-256 oficial** (`SHASUMS256.txt`):
  `57f71ab3652e797d84acddc79c81cc9ff1c6ddb2a1974cdb83f00fee9bff4c73`
- **Versión 24.x LTS posterior estable (≥ 2 semanas)**: **`24.22.3`** (LTS «Krypton»), publicada el **2026-11-10** (21 días).
  - URL oficial: `https://nodejs.org/dist/v24.22.3/node-v24.22.3-win-x64.zip`
  - SHA-256 oficial (`SHASUMS256.txt`): `e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f`
  - Nota: existe `v24.23.0` publicada el **2026-11-30** (< 2 semanas, no elegible aún).
- **Licencia (SPDX)**: `MIT` (con componentes empaquetados bajo licencias permisivas — V8 BSD-3-Clause, OpenSSL Apache-2.0, libuv MIT, ICU Unicode-3.0, zlib Zlib, etc. — documentados íntegramente en el archivo `LICENSE` de la distribución).
- **Obligaciones al redistribuir en un instalador**: Sin copyleft. Conservar el archivo `LICENSE` de Node.js (que incluye los avisos de copyright y licencias de terceros embebidos) dentro de `runtime\node\` o en la documentación de licencias de terceros del instalador.
- **Fuentes oficiales**:
  - Índice de releases: https://nodejs.org/dist/index.json
  - Checksums v24.19.0: https://nodejs.org/dist/v24.19.0/SHASUMS256.txt
  - Checksums v24.22.3: https://nodejs.org/dist/v24.22.3/SHASUMS256.txt
  - Licencia v24.19.0: https://raw.githubusercontent.com/nodejs/node/v24.19.0/LICENSE

## 2. PostgreSQL 17.x binarios portables Windows (EDB zip)

- **Versión estable más reciente de PostgreSQL 17.x (≥ 2 semanas)**: **`17.12`** (publicada por PostgreSQL Global Development Group el **2026-11-12**, 19 días).
- **Empaquetado EDB Windows x64 portable (zip)**:
  - **Compilación `17.12-1` (≥ 2 semanas, `Last-Modified: 2026-11-12`, 19 días)**:
    - URL oficial de descarga: `https://get.enterprisedb.com/postgresql/postgresql-17.12-1-windows-x64-binaries.zip` (386 263 884 bytes)
    - SHA-256 oficial (publicado por EDB en `.sha256`):
      `a2cd8a774389347b70be7748ac4a37ef43cb6ee539c5fc3e85ae264b15e4a04c`
    - Archivo de checksum oficial: `https://get.enterprisedb.com/postgresql/postgresql-17.12-1-windows-x64-binaries.zip.sha256`
  - **Compilación `17.12-2` (enlace actual en la página de EDB, `Last-Modified: 2026-11-19`, 12 días — < 2 semanas hasta 2026-12-03)**:
    - URL oficial (redirección desde `https://sbp.enterprisedb.com/getfile.jsp?fileid=1260728`): `https://get.enterprisedb.com/postgresql/postgresql-17.12-2-windows-x64-binaries.zip` (386 262 342 bytes)
    - SHA-256 oficial (enlazado como `checksum` en la página de descargas de EDB):
      `520c8c6f19abb3b31fa83ec5e486e2f769eedd7593d94e60a7cda8a5bfb4df91`
    - Archivo de checksum oficial: `https://get.enterprisedb.com/postgresql/postgresql-17.12-2-windows-x64-binaries.zip.sha256`
- **Aclaración sobre checksums de EDB**: EDB **sí publica** actualmente un archivo `.sha256` oficial junto al enlace Windows x86-64 en `https://www.enterprisedb.com/download-postgresql-binaries` (antes no lo publicaba para versiones antiguas; en 17.12 tanto `-1` como `-2` tienen `.sha256` publicado en `get.enterprisedb.com`).
- **Licencia (SPDX)**: `PostgreSQL` (licencia permisiva tipo BSD/MIT del PostgreSQL Global Development Group; el zip de EDB también incluye bibliotecas de soporte como OpenSSL `Apache-2.0`, zlib `Zlib`, ICU `Unicode-3.0`, libxml2/libxslt `MIT`, libiconv/gettext `LGPL-2.1` dinámicas y pgAdmin/stack components — verificar en OL-60 si el bundle recorta subdirectorios no usados como `pgAdmin 4` o `doc` y conservar los textos de licencia de los binarios distribuidos).
- **Obligaciones al redistribuir en un instalador**: Sin copyleft fuerte en el motor PostgreSQL (`PostgreSQL`). Conservar el aviso de copyright y los tres párrafos de la PostgreSQL License (y licencias de DLLs empaquetadas en `pgsql\bin\`, incluyendo aviso de LGPL para DLLs enlazadas dinámicamente si se mantienen).
- **Fuentes oficiales**:
  - Notas de release PostgreSQL 17.12: https://www.postgresql.org/docs/release/17.12/
  - Descargas Windows (PostgreSQL): https://www.postgresql.org/download/windows/
  - Binarios portables EDB: https://www.enterprisedb.com/download-postgresql-binaries
  - Checksum 17.12-1: https://get.enterprisedb.com/postgresql/postgresql-17.12-1-windows-x64-binaries.zip.sha256
  - Checksum 17.12-2: https://get.enterprisedb.com/postgresql/postgresql-17.12-2-windows-x64-binaries.zip.sha256
  - Licencia PostgreSQL: https://www.postgresql.org/about/licence/

## 3. Supabase Auth (GoTrue) y toolchain Go

- **Tag estable más reciente (≥ 2 semanas)**: **`v2.198.0`**, publicada el **2026-11-16** (`2026-11-16T15:16:10Z`, 15 días).
  - Nota: existe la estable más reciente `v2.199.0` publicada el **2026-11-25** (`2026-11-25T20:14:55Z`, 6 días; no cumple ≥ 2 semanas).
- **¿Publican binarios oficiales para Windows?**: **No.** Los assets del release `v2.198.0` (y `v2.199.0`) solo cubren Linux y macOS: `auth-v2.198.0-amd64.tar.xz`, `auth-v2.198.0-arm64.tar.gz`, `auth-v2.198.0-arm64.tar.xz`, `auth-v2.198.0-darwin-arm64.tar.gz`, `auth-v2.198.0-x86.tar.gz`. Debe compilarse desde el código fuente del tag con `GOOS=windows GOARCH=amd64`.
- **URL oficial de código fuente (tag)**: `https://github.com/supabase/auth/archive/refs/tags/v2.198.0.tar.gz` (release: `https://github.com/supabase/auth/releases/tag/v2.198.0`).
- **SHA-256 de binario Windows**: **No publicado** (no existe binario Windows oficial; el hash del binario `auth.exe` compilado en CI deberá fijarse/registrarse por el pipeline de build o verificarse contra el commit del tag `v2.198.0`).
- **Versión de Go exigida por `go.mod` (`v2.198.0`)**: **`go 1.27.4`** (confirmado también en `Dockerfile`: `FROM golang:1.27.4-alpine3.23 as build`).
  - Fecha de publicación de `go1.27.4`: **2026-11-10** (21 días, ≥ 2 semanas).
  - URL oficial de descarga (toolchain de compilación Windows amd64, no se redistribuye al usuario final): `https://go.dev/dl/go1.27.4.windows-amd64.zip`
  - SHA-256 oficial (`https://go.dev/dl/?mode=json`): `178ab98950ac69ab25069307dc6ade79f3816e414cce95b4da166a115cde1e7e` (79 077 744 bytes).
  - Licencia de Go: `BSD-3-Clause` (solo toolchain de compilación; runtime estático enlazado exige conservar aviso BSD-3-Clause si aplica).
- **Licencia de Supabase Auth (SPDX)**: `MIT` (`Copyright (c) 2021-2025 Supabase <support@supabase.com>`).
- **Obligaciones al redistribuir en un instalador**: Sin copyleft en Supabase Auth (`MIT`). Incluir el aviso de copyright y texto de la licencia `MIT` de `supabase/auth` (y avisos de dependencias Go enlazadas estáticamente, p. ej. `THIRD_PARTY_NOTICES`, verificando en OL-S1/OL-60 que no haya módulos copyleft fuerte en `go.mod`).
- **Fuentes oficiales**:
  - Releases de `supabase/auth`: https://github.com/supabase/auth/releases/tag/v2.198.0
  - `go.mod` en `v2.198.0`: https://raw.githubusercontent.com/supabase/auth/v2.198.0/go.mod
  - `LICENSE` en `v2.198.0`: https://raw.githubusercontent.com/supabase/auth/v2.198.0/LICENSE
  - Descargas oficiales de Go: https://go.dev/dl/?mode=json
  - Historial de releases de Go: https://go.dev/doc/devel/release
  - Licencia de Go: https://raw.githubusercontent.com/golang/go/go1.27.4/LICENSE

## 4. Caddy (windows-amd64)

- **Versión estable más reciente (≥ 2 semanas)**: **`v2.11.9`**, publicada el **2026-11-05** (`2026-11-05T01:30:24Z`, 26 días).
- **URL oficial de descarga**: `https://github.com/caddyserver/caddy/releases/download/v2.11.9/caddy_2.11.9_windows_amd64.zip` (18 384 117 bytes).
- **Checksums oficiales**:
  - **SHA-256** (campo `digest` inmutable del asset en la API oficial de GitHub Releases de `caddyserver/caddy@v2.11.9`):
    `ad93112d335ee687100c4c9f11bced16ca590377976b7fe7883882b9e797e472`
  - **SHA-512** (publicado por el proyecto en `caddy_2.11.9_checksums.txt`, 128 dígitos hex — **nota**: `checksums.txt` de Caddy usa SHA-512, no SHA-256):
    `98753d5d42650383d00619ac70917a217141f9e92314185bf6c1b8b439cfcfdf8393da0ebb4675c8cb3b23d29a19aabe99dc5aca64fa1bfc3a1ba22509b06871`
  - También incluye firma Cosign (`caddy_2.11.9_windows_amd64.zip.sig` / `.pem`) y SBOM (`caddy_2.11.9_windows_amd64.sbom`).
- **Licencia (SPDX)**: `Apache-2.0`.
- **Obligaciones al redistribuir en un instalador**: Sin copyleft. Apache-2.0 exige incluir una copia del archivo `LICENSE` (y `NOTICE` si existe) junto con el binario redistribuido y no usar marcas registradas de Caddy salvo uso nominativo.
- **Fuentes oficiales**:
  - Release `v2.11.9`: https://github.com/caddyserver/caddy/releases/tag/v2.11.9
  - `caddy_2.11.9_checksums.txt` (SHA-512): https://github.com/caddyserver/caddy/releases/download/v2.11.9/caddy_2.11.9_checksums.txt
  - API del release (digest SHA-256 del asset): https://api.github.com/repos/caddyserver/caddy/releases/tags/v2.11.9
  - Licencia: https://raw.githubusercontent.com/caddyserver/caddy/v2.11.9/LICENSE

## 5. cloudflared (windows-amd64)

- **Versión estable más reciente (≥ 2 semanas)**: **`2026.11.1`**, publicada el **2026-11-17** (`2026-11-17T15:11:01Z`, 14 días cumplidos al 2026-12-01).
  - Nota: la inmediatamente anterior con margen amplio es **`2026.11.0`** (`2026-11-12T12:23:45Z`, 19 días; SHA-256 `d5c1d82031da6253dcdcff64c944cd0fe063016edeb2e4fd088075fc9bd52d0a`); y existe **`2026.11.2`** (`2026-11-23T13:10:20Z`, 8 días — < 2 semanas, no elegible aún).
- **URL oficial de descarga (`2026.11.1`)**: `https://github.com/cloudflare/cloudflared/releases/download/2026.11.1/cloudflared-windows-amd64.exe` (55 483 112 bytes).
- **SHA-256 oficial** (publicado en las notas del release en GitHub):
  `341deda3db5ec498a0482254d6c38c0b7cf01a30c37bb5dd95d2216d08955e35`
- **Licencia (SPDX)**: `Apache-2.0` (no existe archivo `NOTICE` en la raíz del repositorio; sí existe `LICENSE` estándar Apache 2.0).
- **Obligaciones al redistribuir en un instalador**:
  - **Código/binario `cloudflared`**: Sin copyleft. Apache-2.0 permite redistribuir el binario compilado dentro del instalador de superRestaurant, conservando una copia del archivo `LICENSE` y sin usar marcas registradas de Cloudflare para sugerir patrocinio o afiliación.
  - **Restricciones en los términos de servicio de Cloudflare (uso embebido en producto redistribuible)**: Aunque el binario `cloudflared` es Apache-2.0, el **servicio** Cloudflare Tunnel se rige por el *Self-Serve Subscription Agreement* (`https://www.cloudflare.com/terms/`). En particular:
    - **Sección 2.2.1 (Restrictions)**: sin permiso escrito expreso de Cloudflare, está prohibido *(a)* **rentar, arrendar, prestar, exportar o revender acceso a los Servicios a terceros, o registrar cuentas en nombre de un tercero** (*«rent, lease, loan, export, or sell access to the Services to any third party, or sign up for the Services on behalf of a third party»*); *(d)* usar marcas de Cloudflare sin consentimiento; *(e)* automatizar la creación de múltiples cuentas.
    - **Sección 2.7 (Acceptable Use)**: prohíbe implicar falsamente patrocinio o asociación con Cloudflare.
    - **Implicación directa para superRestaurant**: **No se puede** embebir un token de túnel propiedad del proveedor de superRestaurant ni revender el túnel como servicio propio bajo una sola cuenta de Cloudflare. En cambio, la arquitectura del plan (`PLAN.md` §2.3 y OL-53) **sí es compatible**: el instalador solo empaqueta el binario Apache-2.0 inactivo por defecto, y cada restaurante (cliente final) crea y posee su propia cuenta de Cloudflare y su propio token de túnel, que el técnico introduce en `Configurar-Acceso-Remoto.bat`.
- **Fuentes oficiales**:
  - Release `2026.11.1`: https://github.com/cloudflare/cloudflared/releases/tag/2026.11.1
  - Release `2026.11.0`: https://github.com/cloudflare/cloudflared/releases/tag/2026.11.0
  - Licencia: https://raw.githubusercontent.com/cloudflare/cloudflared/2026.11.1/LICENSE
  - Cloudflare Self-Serve Subscription Agreement: https://www.cloudflare.com/terms/

## 6. Inno Setup (6.x)

- **Versión estable 6.x más reciente (≥ 2 semanas)**: **`6.7.4`** (tag `is-6_7_4`), publicada el **2026-10-28** (`2026-10-28T19:24:58Z`, 34 días).
  - Nota: existe además la rama estable recomendada por JR Software **`7.1.1`** (tag `is-7_1_1`, publicada el mismo **2026-10-28**, 34 días; instalador `innosetup-7.1.1-x64.exe`, URL `https://github.com/jrsoftware/issrc/releases/download/is-7_1_1/innosetup-7.1.1-x64.exe`, SHA-256 oficial en `.issig`: `8a5a6711c3766a6e5fb74f280ba0e3551e719ce94538d901fdbd1f8f9920b3f0`). El brief pide la línea estable `6.x` (`6.7.4`), cuya licencia es idéntica.
- **Instalador oficial para CI (descarga directa preferida sobre Chocolatey)**:
  - **URL oficial de descarga (`6.7.4`)**: `https://github.com/jrsoftware/issrc/releases/download/is-6_7_4/innosetup-6.7.4.exe` (10 604 576 bytes).
  - **SHA-256 oficial** (campo `file-hash` del archivo firmado oficial `innosetup-6.7.4.exe.issig` publicado en el mismo release):
    `a549929319f9120716677c685535ca4671e4b937b5fdc87e2585f32d8eb30e8c`
  - **Nota sobre Chocolatey (`choco install innosetup`)**: El paquete de la comunidad `InnoSetup` en `https://community.chocolatey.org/packages/InnoSetup` iba rezagado en `6.7.1` al momento de la consulta. Para CI determinista se recomienda descargar directamente `innosetup-6.7.4.exe` desde GitHub Releases (`jrsoftware/issrc`), verificar su SHA-256 (o firma `.issig`) e instalar de forma desatendida (`/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CURRENTUSER`).
- **Licencia (SPDX)**: `LicenseRef-Inno-Setup` (licencia permisiva propia tipo zlib/BSD de Jordan Russell y Martijn Laan; no tiene identificador SPDX estándar).
- **Condiciones para uso comercial y redistribución del instalador compilado**:
  - **Texto legal (`license.txt`, idéntico en 6.7.4 y 7.1.1)**: Permite expresamente usar Inno Setup **para cualquier propósito, incluidas aplicaciones comerciales**, y modificar/redistribuir el software sujeto a 4 condiciones: (1) conservar avisos de copyright en código fuente, (2) conservar avisos de copyright y direcciones web existentes en distribuciones binarias (p. ej. cuadros *About*), (3) no tergiversar el origen (un agradecimiento en la documentación del producto es apreciado pero **no requerido**), y (4) marcar claramente versiones modificadas. **Sin copyleft**: el instalador `setup.exe` generado que empaqueta superRestaurant puede distribuirse comercialmente sin afectar la licencia de superRestaurant.
  - **Solicitud comercial de JR Software (`jrsoftware.org/inno-setup/purchase` e `isinfo.php`)**: JR Software declara en su sitio web: *«To support our development efforts, we request that all commercial users of Inno Setup purchase licenses, regardless of the version being used»* (licencias perpetuas Single User / Team / Enterprise con 2 años de actualizaciones y clave activable por registro en `HKCU\Software\Jordan Russell\Inno Setup\License`). Legalmente `license.txt` sigue permitiendo uso comercial gratuito, pero el proyecto debe **decidir explícitamente** (ver «Riesgos de licencia») si adquiere una licencia comercial en respeto a la solicitud de los autores al pasar a distribución comercial.
- **Fuentes oficiales**:
  - Release `is-6_7_4`: https://github.com/jrsoftware/issrc/releases/tag/is-6_7_4
  - Firma/SHA-256 `6.7.4`: https://github.com/jrsoftware/issrc/releases/download/is-6_7_4/innosetup-6.7.4.exe.issig
  - Release `is-7_1_1`: https://github.com/jrsoftware/issrc/releases/tag/is-7_1_1
  - Página oficial de descargas: https://jrsoftware.org/isdl.php
  - Licencia `license.txt` (6.7.4): https://raw.githubusercontent.com/jrsoftware/issrc/is-6_7_4/license.txt
  - Licencias comerciales JR Software: https://jrsoftware.org/inno-setup/purchase
  - FAQ oficial: https://jrsoftware.org/isfaq.php

## 7. Windows Sandbox

- **Tipo**: Característica opcional integrada de Windows (no se distribuye en el instalador; se usa en OL-80 para probar `setup.exe` en un entorno limpio sin Node, Docker ni Git).
- **Licencia**: Cubierta por la licencia existente de Windows 10/11 del equipo de desarrollo/pruebas (sin redistribución ni costo adicional).
- **Requisitos oficiales (Microsoft Learn)**:
  - **Edición y versión de SO**: Windows 10 **Pro, Enterprise o Education** (versión **1903 o posterior**, compilación ≥ 18305) o Windows 11 Pro, Enterprise o Education. *(No disponible en ediciones Home.)*
  - **Arquitectura**: AMD64 (x64) — o ARM64 en Windows 11 22H2+.
  - **Virtualización**: Capacidades de virtualización por hardware (Intel VT-x / AMD-V) **habilitadas en BIOS/UEFI** (o virtualización anidada si corre en VM: `Set-VMProcessor -VMName <VMName> -ExposeVirtualizationExtensions $true`).
  - **Hardware mínimo**: ≥ 4 GB de RAM (8 GB recomendados), ≥ 1 GB de espacio libre en disco (SSD recomendado), ≥ 2 núcleos de CPU (4 núcleos con hyper-threading recomendados).
- **Compatibilidad con el equipo del proyecto**: El equipo tiene **Windows 10 Pro `10.0.19045`** (Windows 10 22H2, build 19045 > 18305 / versión 1903). **Cumple los requisitos de SO y edición**; solo requiere confirmar que la virtualización esté activa en BIOS/UEFI y habilitar la característica.
- **Cómo habilitarlo (documentación oficial; requiere reinicio)**:
  - **Opción A — Interfaz gráfica**: Abrir **Activar o desactivar las características de Windows** (*Turn Windows features on or off*), marcar **Espacio aislado de Windows** (*Windows Sandbox*), pulsar **Aceptar** y reiniciar.
  - **Opción B — PowerShell como Administrador**:
    ```powershell
    Enable-WindowsOptionalFeature -FeatureName "Containers-DisposableClientVM" -All -Online
    ```
    Reiniciar el equipo cuando lo solicite.
- **Fuentes oficiales**:
  - Descripción general: https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-overview
  - Requisitos e instalación: https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-install

## 8. Android (JDK 17 Temurin + Android SDK para Expo / React Native)

- **Versiones declaradas en `apps/mobile/package.json`**:
  - `expo`: **`57.0.21`** (Expo SDK 57)
  - `react-native`: **`0.86.3`** (publicada `2026-08-24`)
  - `react`: **`19.2.3`**
- **JDK recomendado (solo versión, sin descargas)**:
  - **Versión mayor exigida por React Native `0.86.3`**: **JDK 17** (`sourceCompatibility = JavaVersion.VERSION_17`, `targetCompatibility = JavaVersion.VERSION_17`, `jvmToolchain(17)` en `packages/react-native/ReactAndroid/build.gradle.kts`, y recomendación oficial de `reactnative.dev/docs/set-up-your-environment`: *«we recommend JDK 17. You may encounter problems using higher JDK versions»*).
  - **Eclipse Temurin 17 estable (≥ 2 semanas)**: **`jdk-17.0.21+9`** (`17.0.21+9`), publicada el **2026-10-22** (`2026-10-22T17:28:09Z`, 40 días).
    - Nota: existe la actualización menor `jdk-17.0.21.1+2` publicada el **2026-11-18** (13 días — < 2 semanas al 2026-12-01; cumple 14 días el 2026-12-02).
  - **Licencia de Eclipse Temurin (OpenJDK)**: `GPL-2.0-with-classpath-exception` (uso exclusivo en CI para compilar el APK; no se redistribuye).
- **Android SDK / Build-Tools / NDK recomendados por Expo SDK 57 + React Native `0.86.3`** (confirmados en `facebook/react-native@v0.86.3/packages/react-native/gradle/libs.versions.toml` y `docs.expo.dev/versions/v57.0.0/sdk/build-properties/`):
  - **`compileSdkVersion` / SDK Platform**: **`36`** (paquete `sdkmanager`: `platforms;android-36`, Android 16)
  - **`targetSdkVersion`**: **`36`**
  - **`minSdkVersion`**: **`24`** (Android 7.0)
  - **`buildToolsVersion`**: **`36.0.0`** (paquete `sdkmanager`: `build-tools;36.0.0`)
  - **`ndkVersion`**: **`27.1.12297006`** (paquete `sdkmanager`: `ndk;27.1.12297006`)
  - **Android Gradle Plugin (AGP)**: **`8.12.0`**
  - **Kotlin**: **`2.1.20`**
  - **Gradle wrapper**: **`9.3.1`** (RN `0.86.3`; plantilla `expo-template-bare-minimum` en `main` usa `9.4.1`)
- **Licencia del Android SDK**: Android Software Development Kit License Agreement (términos propietarios de Google; uso exclusivo en CI para compilar el APK, sin redistribución del SDK).
- **Fuentes oficiales**:
  - `apps/mobile/package.json` del repositorio (`expo@57.0.21`, `react-native@0.86.3`)
  - Adoptium API v3 Temurin 17 Windows x64: https://api.adoptium.net/v3/assets/feature_releases/17/ga?architecture=x64&heap_size=normal&image_type=jdk&jvm_impl=hotspot&os=windows&page_size=5&project=jdk&vendor=eclipse
  - Licencia OpenJDK 17 (Adoptium): https://raw.githubusercontent.com/adoptium/jdk17u/master/LICENSE
  - React Native `0.86.3` `libs.versions.toml`: https://raw.githubusercontent.com/facebook/react-native/v0.86.3/packages/react-native/gradle/libs.versions.toml
  - React Native `0.86.3` `ReactAndroid/build.gradle.kts`: https://raw.githubusercontent.com/facebook/react-native/v0.86.3/packages/react-native/ReactAndroid/build.gradle.kts
  - React Native `0.86.3` `gradle-wrapper.properties`: https://raw.githubusercontent.com/facebook/react-native/v0.86.3/gradle/wrapper/gradle-wrapper.properties
  - Expo SDK 57 `expo-build-properties`: https://docs.expo.dev/versions/v57.0.0/sdk/build-properties/
  - Expo SDK 57 changelog: https://expo.dev/changelog/sdk-57
  - React Native Environment Setup: https://reactnative.dev/docs/set-up-your-environment

---

## Riesgos de licencia

1. **Sin copyleft fuerte (GPL/AGPL) en los 5 binarios redistribuidos**: Node.js (`MIT`), PostgreSQL (`PostgreSQL`), Supabase Auth (`MIT` + runtime Go `BSD-3-Clause`), Caddy (`Apache-2.0`) y `cloudflared` (`Apache-2.0`) son todos de licencia permisiva. **Sí requieren atribución**: el instalador debe incluir un archivo consolidado de avisos (`THIRD_PARTY_LICENSES.txt` / carpeta `licenses\`) con los textos `LICENSE` de Node.js, PostgreSQL, Supabase Auth, Go, Caddy y `cloudflared`.
2. **Contenido adicional del zip EDB de PostgreSQL (LGPL dinámica y herramientas extra)**: el zip completo `postgresql-17.12-1-windows-x64-binaries.zip` (~368 MiB) incluye no solo el servidor PostgreSQL (`bin\`, `lib\`, `share\`), sino también componentes empaquetados por EDB como `pgAdmin 4`, `StackBuilder`, `doc`, `include` y DLLs de soporte (`libiconv`/`libintl` bajo `LGPL-2.1`, OpenSSL `Apache-2.0`, ICU, libxml2). En OL-60/OL-61 conviene: (a) copiar al bundle únicamente `bin\`, `lib\` y `share\` necesarios para `initdb`/`postgres`/`pg_dump`/`pg_restore`/`psql`, excluyendo `pgAdmin 4` y `doc`; (b) conservar las DLLs `LGPL-2.1` como enlaces dinámicos intactos junto con su aviso de licencia.
3. **Dependencias transitivas de GoTrue (`supabase/auth@v2.198.0`)**: `supabase/auth` es `MIT`, pero al compilar un binario Go estático se enlazan decenas de módulos de `go.mod`. Antes de cerrar OL-60 debe ejecutarse una verificación de licencias de `go.mod` (p. ej. `go-licenses` en CI) para confirmar que ningún módulo transitivo sea GPL/AGPL y generar su bloque de atribución.
4. **Términos de servicio de Cloudflare (`cloudflared` embebido)**: el binario `cloudflared` es `Apache-2.0` y se puede redistribuir en el instalador, **pero** el *Cloudflare Self-Serve Subscription Agreement* §2.2.1 prohíbe revender acceso a Cloudflare Tunnel o registrar cuentas de Cloudflare en nombre de terceros. Riesgo controlado siempre que: (a) `cloudflared` se entregue desactivado y sin credenciales; (b) cada restaurante sea titular de su propia cuenta gratuita de Cloudflare y su propio token (OL-53); (c) la UI y documentación no impliquen patrocinio ni afiliación con Cloudflare (§2.7).
5. **Inno Setup — solicitud de licencia comercial**: aunque `license.txt` (idéntico en `6.7.4` y `7.1.1`) autoriza legalmente el uso comercial gratuito y la redistribución del `setup.exe` compilado, JR Software solicita explícitamente en `jrsoftware.org/inno-setup/purchase` que **todos los usuarios comerciales adquieran una licencia** (Single User / Team / Enterprise, pago perpetuo con 2 años de actualizaciones). No es un bloqueo legal por `license.txt`, pero sí una decisión de política/cumplimiento ético antes de comercialización.
6. **Temurin JDK 17 y Android SDK**: ambos son exclusivamente herramientas de compilación en CI (OL-S5 / OL-41) y no se empaquetan en `setup.exe` ni en el APK; por tanto `GPL-2.0-with-classpath-exception` (Temurin) y la licencia propietaria del Android SDK no introducen obligaciones de redistribución en los artefactos entregados al restaurante.

## Alternativas

- **Si Cloudflare ToS o la fricción de crear cuenta/dominio por restaurante resultan problemáticos**: **Tailscale Funnel** (ya prevista en ADR-018 / `PLAN.md` §2.3 y OL-53; cliente `tailscale` bajo `BSD-3-Clause`, sin dominio propio requerido) o un **reverse proxy propio** sobre WireGuard/FRP alojado por superRestaurant si se opta por ofrecer acceso remoto gestionado como servicio propio.
- **Si se desea evitar la solicitud de licencia comercial de Inno Setup**: **WiX Toolset** (`Apache-2.0` / Ms-RL según versión, nativo MSI en Windows CI) o **NSIS** (`Zlib`, sin solicitud de licencia comercial), manteniendo instalación por usuario sin privilegios de administrador.
- **Si `supabase/auth` (`GoTrue`) falla al compilar o pasar las 6 pruebas en Windows (OL-S1) o alguna dependencia de `go.mod` tuviera licencia incompatible**: activar **Plan B (`local-auth` en NestJS)** definido en ADR-018 §2.2 y `PLAN.md` §4 (`OL-13B`).
- **Si el zip de EDB genera problemas de tamaño o mantenimiento de checksums**: mantener la depuración del zip en `tools/release/bundle.mjs` (conservar solo `bin/`, `lib/`, `share/`) o evaluar compilar PostgreSQL 17 desde fuentes oficiales en CI (`PostgreSQL` license pura, sin extras de EDB).

## Comandos ejecutados, tamaños de referencia y sorpresas

- **Entorno y modo**: solo consultas HTTP/API de solo lectura contra fuentes oficiales (sin descargas de binarios, sin instalación ni ejecución).
- **Comandos ejecutados (resumen)**:
  1. `Invoke-WebRequest` / `Invoke-RestMethod` contra `nodejs.org/dist/index.json`, `nodejs.org/dist/v24.19.0/SHASUMS256.txt`, `nodejs.org/dist/v24.22.3/SHASUMS256.txt` y `raw.githubusercontent.com/nodejs/node/v24.19.0/LICENSE`.
  2. `Invoke-WebRequest` + HTTP `HEAD` contra `enterprisedb.com/download-postgresql-binaries`, `sbp.enterprisedb.com/getfile.jsp?fileid=1260728`, `get.enterprisedb.com/postgresql/postgresql-17.12-{1,2}-windows-x64-binaries.zip{,.sha256}`, `postgresql.org/docs/release/17.12/` y `postgresql.org/about/licence/`.
  3. GitHub Releases API y archivos raw (`go.mod`, `Dockerfile`, `LICENSE`) contra `supabase/auth` (`v2.198.0`), `go.dev/dl/?mode=json`, `go.dev/doc/devel/release`, `caddyserver/caddy` (`v2.11.9` + `caddy_2.11.9_checksums.txt`), `cloudflare/cloudflared` (`2026.11.1`, `2026.11.0`) y `cloudflare.com/terms/`.
  4. GitHub Releases API + `.issig` + `license.txt` contra `jrsoftware/issrc` (`is-6_7_4`, `is-7_1_1`), `jrsoftware.org/isdl.php`, `isinfo.php`, `isfaq.php`, `inno-setup/purchase` y `community.chocolatey.org/packages/InnoSetup`.
  5. `learn.microsoft.com` (Windows Sandbox overview & install), Adoptium API v3 (`feature_releases/17/ga`), `facebook/react-native@v0.86.3` (`libs.versions.toml`, `ReactAndroid/build.gradle.kts`, `gradle-wrapper.properties`), `docs.expo.dev/versions/v57.0.0/sdk/build-properties/` y `expo.dev/changelog/sdk-57`.
- **Tamaños publicados de los artefactos (según API oficial / HTTP `HEAD`, sin descargar)**:
  - `postgresql-17.12-1-windows-x64-binaries.zip`: `386 263 884` bytes (~368.4 MiB) *(y `17.12-2`: `386 262 342` bytes)*
  - `go1.27.4.windows-amd64.zip` (solo CI): `79 077 744` bytes (~75.4 MiB)
  - `cloudflared-windows-amd64.exe`: `55 483 112` bytes (~52.9 MiB)
  - `caddy_2.11.9_windows_amd64.zip`: `18 384 117` bytes (~17.5 MiB)
  - `innosetup-6.7.4.exe` (solo CI): `10 604 576` bytes (~10.1 MiB)
  - `node-v24.19.0-win-x64.zip`: tamaño no consultado por `HEAD` (solo `SHASUMS256.txt` verificado).
- **Sorpresas detectadas**:
  1. **EDB sí publica SHA-256** para PostgreSQL 17.12 (`17.12-1` del `2026-11-12` y `17.12-2` del `2026-11-19`); la página de EDB ya apunta a `17.12-2` (< 2 semanas hasta `2026-12-03`), pero `17.12-1` sigue disponible con `.sha256` oficial.
  2. **`caddy_2.11.9_checksums.txt` publica SHA-512 (128 hex), no SHA-256**. El SHA-256 oficial verificable proviene del campo `digest` del asset en la API de GitHub Releases (`sha256:ad93112d…7e472`). OL-60 debe soportar verificar ambos o fijar el SHA-256 del asset y validar opcionalmente el SHA-512 de `checksums.txt`.
  3. **Inno Setup tiene línea estable `7.1.1` además de `6.7.4`** (ambas del `2026-10-28` con `license.txt` idéntico y SHA-256 firmado dentro de `.issig`), y JR Software solicita compra de licencia comercial en su sitio web; además, Chocolatey iba atrasado en `6.7.1`.
  4. **Temurin `jdk-17.0.21.1+2`** fue publicada el `2026-11-18` (13 días), así que el corte de ≥ 2 semanas al `2026-12-01` deja a **`jdk-17.0.21+9`** (`2026-10-22`) como la versión elegible hoy.

