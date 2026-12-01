SIGUE

# Spike OL-S4 — Caddy con CA local y túnel rápido de Cloudflare

- **Fecha:** 2026-12-01
- **Nivel:** B (spike reversible)
- **Veredicto:** `SIGUE` — Caddy `v2.11.9` sirve HTTPS en loopback (`127.0.0.1`) con CA local sin tocar el almacén de certificados de Windows, enruta los tres sitios de `PLAN.md §2.1`, y `cloudflared` `2026.11.2` publica `:8444` por *quick tunnel* validando TLS con `--origin-ca-pool` (sin `--no-tls-verify`) y entregando `CF-Connecting-IP` al stub del API.

---

## 1. Binarios descargados, versiones, tamaños y hashes

Todos los binarios y certificados se almacenaron fuera del repositorio en `C:/tmp/ol-spikes/OL-S4/` y las versiones/hashes quedaron fijados en `spikes/operable-local/OL-S4/versions.json`.

| Componente | Versión | Publicación | Fuente oficial | Tamaño medido | Hash verificado |
|---|---|---|---|---|---|
| **Caddy** (`caddy_2.11.9_windows_amd64.zip`) | `v2.11.9` (≥ 2 semanas: 26 días) | `2026-11-05T01:30:24Z` | `caddyserver/caddy` releases | Zip: `18,384,117 B` (17.53 MiB) · `caddy.exe`: `52,010,496 B` (49.60 MiB) | SHA-512 zip (`caddy_2.11.9_checksums.txt`, **OK**): `98753d5d42650383d00619ac70917a217141f9e92314185bf6c1b8b439cfcfdf8393da0ebb4675c8cb3b23d29a19aabe99dc5aca64fa1bfc3a1ba22509b06871` <br> SHA-256 `caddy.exe`: `2622e239c79df700b0eb92cbd950d1edee365e155a7859f358f0e55f002df591` |
| **cloudflared** (`cloudflared-windows-amd64.exe`) | `2026.11.2` | `2026-11-23T13:10:20Z` | `cloudflare/cloudflared` releases | `55,470,800 B` (52.90 MiB) | SHA-256 (`2026.11.2` release notes, **OK**): `555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113` |

Tamaño total descomprimido de ambos binarios (`caddy.exe` + `cloudflared.exe`): **107,481,296 B (~102.50 MiB)**.

---

## 2. Diseño verificado y notas técnicas para implementación

### 2.1 CA local y resguardo de la clave privada en OL-21
- `node:crypto` en Node `v24.19.0` permite inspeccionar y verificar `X509Certificate`, pero no emite ni firma certificados X.509 sin dependencias externas. Por ello `spikes/operable-local/OL-S4/make-ca.mjs` invoca `C:/Program Files/Git/usr/bin/openssl.exe` (`OpenSSL 3.5.9`) para emitir:
  - `root.crt` / `root.key`: CA raíz (`CN=superRestaurant Local CA`, `CA:TRUE, pathlen:0`, válida 10 años / 3650 días).
  - `server.crt` / `server.key`: certificado de servidor (`CN=localhost`, SAN `DNS:localhost, IP:127.0.0.1`, `serverAuth`, válido 2 años / 730 días) firmado por la CA local.
- **Nota de seguridad para OL-21:** la CA solo firma certificados locales (`localhost`/`127.0.0.1`) durante `init` o renovación; su clave privada (`root.key`) **no** debe quedar en claro junto a los certificados que lee Caddy. En OL-21 (`apps/local-host/src/init.ts`), `root.key` se cifrará con DPAPI del usuario de Windows (`ProtectedData`, `CurrentUser`) dentro de `data\config\secrets.dat` (OL-20 / `PLAN.md §2.5`), dejando en `data\ca\` únicamente `root.crt`, `server.crt` y `server.key`. Ningún paso del spike tocó el almacén de certificados de la máquina ni del usuario.

### 2.2 Enrutamiento Caddy y `strip_prefix` para GoTrue
- `spikes/operable-local/OL-S4/Caddyfile` define los tres sitios en loopback (`bind 127.0.0.1`, `auto_https off`, `admin off`, `tls server.crt server.key`):
  - `https://:8443` → `127.0.0.1:3000` (web)
  - `https://:8444`:
    - `handle /auth/v1/*` → `uri strip_prefix /auth/v1` + `reverse_proxy 127.0.0.1:9999` (GoTrue sirve sus endpoints en la raíz `/health`, `/token`, `/user`, etc., por lo que **sí** requiere `strip_prefix /auth/v1`).
    - `handle /storage/v1/object/public/*` → `uri strip_prefix /storage/v1/object/public` + `root * C:/tmp/ol-spikes/OL-S4/storage` + `file_server` (solo lectura, sin listado de directorio).
    - `handle` (resto) → `reverse_proxy 127.0.0.1:3001` (API).
  - `https://:8445` → `127.0.0.1:3002` (KDS).

### 2.3 `trusted_proxies` y lectura de `CF-Connecting-IP` (OL-16)
- En el bloque global de Caddy se configuró `trusted_proxies static 127.0.0.1/32 ::1/128` (desactivado para cualquier origen fuera de loopback).
- Cuando la petición entra por `cloudflared` local hacia `https://localhost:8444`, Caddy recibe la conexión desde `127.0.0.1`, conserva la cabecera `CF-Connecting-IP` enviada por el borde de Cloudflare y concatena el salto local en `X-Forwarded-For` (`<ip-cliente>, 127.0.0.1`).
- En OL-16 (`apps/api`), el API confiará en 1 salto de proxy en `DEPLOYMENT_MODE=local` y solo aceptará `CF-Connecting-IP` cuando la conexión venga del loopback confiable (Caddy/cloudflared); además `/bienvenida` y `/estado` rechazarán cualquier petición que traiga `CF-Connecting-IP` o `Cf-Ray` (`PLAN.md §2.5`).

### 2.4 Túnel rápido con `--origin-ca-pool`
- `cloudflared tunnel --url https://localhost:8444 --origin-ca-pool C:\tmp\ol-spikes\OL-S4\ca\root.crt --no-autoupdate` funcionó sin necesidad de `--no-tls-verify`, validando el certificado de Caddy contra nuestra CA local de punta a punta.

---

## 3. Comandos ejecutados y salida real

Comando de verificación reproducible:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "spikes\operable-local\OL-S4\run.ps1"
```

Salida real (recortada a lo relevante):

```text
== 1. Generando CA local y certificado de servidor ==
{
  "openssl": "C:/Program Files/Git/usr/bin/openssl.exe",
  "outDir": "C:\\tmp\\ol-spikes\\OL-S4\\ca",
  "ca": {
    "subject": "CN=superRestaurant Local CA",
    "validFrom": "Dec  1 16:57:24 2026 GMT",
    "validTo": "Nov 28 16:57:24 2036 GMT",
    "ca": true
  },
  "server": {
    "subject": "CN=localhost",
    "issuer": "CN=superRestaurant Local CA",
    "subjectAltName": "DNS:localhost, IP Address:127.0.0.1",
    "validFrom": "Dec  1 16:57:24 2026 GMT",
    "validTo": "Nov 30 16:57:24 2028 GMT",
    "verifiedByCa": true
  }
}
== 2. Validando Caddyfile ==
Valid configuration
== 3. Iniciando stubs y Caddy ==
== 4. Verificando rutas locales con --cacert ==
OK 3 rutas locales (:8443 web='web ok', :8444 auth='auth ok' storage='storage ok' api='api', :8445 kds='kds ok')
== 5. Verificando rechazo sin --cacert ==
OK rechazo sin CA (exit=60): curl: (60) schannel: SEC_E_UNTRUSTED_ROOT (0x80090325) - The certificate chain was issued by an authority that is not trusted.
== 6. Iniciando quick tunnel de cloudflared (--origin-ca-pool) ==
Tunnel URL: https://met-eligibility-factory-pharmaceutical.trycloudflare.com (registered=True)
OK ruta publica por tunel (https://met-eligibility-factory-pharmaceutical.trycloudflare.com/auth/v1/health='auth ok', /algo service='api')
OK cabecera CF-Connecting-IP visible (CF-Connecting-IP='189.173.58.67', X-Forwarded-For='189.173.58.67, 127.0.0.1')
== 7. Limpiando procesos ==
```

---

## 4. Sorpresas y hallazgos operativos

1. **Schannel en Windows `curl.exe` exige `--ssl-no-revoke` con CA local sin CRL/OCSP:** sin esa bandera, `curl --cacert root.crt` falla con `curl: (60) schannel: the revocation status is unknown`. Con `--ssl-no-revoke`, la validación de cadena sigue siendo estricta: sin `--cacert` rechaza con `SEC_E_UNTRUSTED_ROOT (0x80090325)`.
2. **`curl.exe` de Git for Windows (`mingw64/bin/curl.exe`) es build Debug:** imprime `WARNING: this libcurl is Debug-enabled, do not use in production` en `stderr`, lo cual dispara error bajo PowerShell `$ErrorActionPreference = 'Stop'`. `run.ps1` usa `C:\Windows\System32\curl.exe` (`curl 8.13.0`).
3. **Caché negativo DNS en Windows para `*.trycloudflare.com`:** consultar el subdominio recién emitido por `cloudflared` antes de que propague puede dejar un NXDOMAIN en la caché del cliente DNS de Windows. Consultar primero `Resolve-DnsName -Server 1.1.1.1 -DnsOnly` y pasar `--resolve` a `curl` evitó la flakiness (en producción con túnel nombrado y DNS fijo en Cloudflare esto no aplica).
4. **Rate limit (`429`) en `trycloudflare.com` ante solicitudes seguidas:** ejecutar varios *quick tunnels* consecutivos puede devolver `quick tunnel provisioning failed with status 429: [10000] Tunnelstore request failed`; esperar ~20 s despeja el límite (en producción con túnel nombrado por token esto no aplica).
5. **Comillas en `Start-Process -ArgumentList`:** las rutas con espacios en el perfil de usuario requieren comillas internas al pasarse a `Start-Process` en Windows PowerShell.
