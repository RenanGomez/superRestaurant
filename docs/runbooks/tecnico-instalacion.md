# Runbook del técnico — instalación y operación local de superRestaurant 1.0

- Versión del producto: **1.0** (paquete local Windows, modo `local`).
- Fecha: 2026-12-14. Autor: orquestador DeepSeek V4.1 Flash (AGENTS §19.7).
- Para quién: técnico que instala, actualiza, respalda o diagnostica la PC de un restaurante.
- Alcance: paquete instalable en una PC Windows con PostgreSQL, GoTrue, API, web, KDS y gateway locales. No cubre hosting en Supabase ni el túnel de Cloudflare (fuera de esta versión).
- Evidencia de referencia: `docs/agentic/ol-evidence/m30-first-boot-fix-2026-12-13.md`, `m31-operable-local-day-2026-12-13.md`, `m32-chaos-2026-12-14.md`.

> **Estado real de esta versión.** El instalador, el primer arranque, la jornada completa, el respaldo/restauración y el drill de resiliencia están verificados en CI con el paquete real. El asistente de bienvenida (`/bienvenida`, OL-30/S3) **todavía no está en el build**: la cuenta inicial, el restaurante y la sucursal se aprovisionan con el procedimiento interno de siembra. No prometas al dueño un asistente que no existe.

## 1. Requisitos de la PC

| Elemento | Mínimo | Recomendado |
|---|---|---|
| Windows | 10 u 11, 64 bits | Windows 11 actualizado |
| RAM | 8 GB | 16 GB |
| Disco libre | 10 GB | 20 GB (datos, respaldos y logs) |
| Permisos | Usuario con permiso de escritura en `C:\superRestaurant` | Instalación por usuario, sin administrador |
| Red | Ninguna para operar en local | LAN para KDS/tablet; internet solo para actualizar |

La instalación es **por usuario** y no requiere elevación (`PrivilegesRequired=lowest`). El instalador crea `C:\superRestaurant` por defecto.

## 2. Puertos y direcciones (solo loopback)

Todos los servicios escuchan en `127.0.0.1`; el gateway no publica nada al exterior.

| Puerto | Servicio | Uso |
|---:|---|---|
| 8440 | Página `/estado` | Semáforo, respaldo, disco, reinicio de servicios |
| 8443 | Web (gateway) | Caja, captura, pedidos, menú, reportes: `https://localhost:8443` |
| 8444 | API + Auth + storage (gateway) | `https://localhost:8444/api/v1/...`, `/auth/v1/...` |
| 8445 | KDS (gateway) | Pantalla de cocina: `https://localhost:8445` (también `https://localhost:8444/kds/`) |
| 9999 | GoTrue (interno) | Solo a través del gateway |
| 54322 | PostgreSQL (interno) | Solo conexiones locales con TLS |

Antes de instalar, comprueba que estén libres:

```powershell
Get-NetTCPConnection -State Listen |
  Where-Object LocalPort -in 8440,8443,8444,8445,9999,54322
```

Si alguno está ocupado, identifica el proceso (`Get-Process -Id <OwningProcess>`) y libera el puerto antes de continuar.

## 3. Estructura instalada

```text
C:\superRestaurant\
  app\<version>\        API, web standalone, KDS, local-host, SQL y bootstrap
  app\current           junction a app\<version> (la crea el instalador)
  runtime\              node, pgsql, gotrue, caddy, cloudflared
  data\                 DATOS DEL RESTAURANTE — nunca borrar
    pgdata\             clúster PostgreSQL
    storage\            imágenes de catálogo
    config\             install.json, secrets.dat (DPAPI), Caddyfile
    logs\               postgres.log, gotrue.log, api.log, web.log, kds.log, caddy.log
    backups\            respaldos .dump
    ca\                 root.crt y certificado del servidor local
  Iniciar superRestaurant.bat
  Detener.bat
  Estado.bat
  Respaldar.bat
  Restaurar.bat
  Diagnostico.bat
  INVENTARIO.sha256
```

- `data\` **sobrevive** a reinstalaciones, actualizaciones y desinstalaciones (`Flags: uninsneveruninstall`).
- `app\current` es una junction creada con `mklink /J`; el desinstalador la elimina sin recorrer su destino.
- No edites `app\current` a mano: usa el instalador o `local-host update <version>`.

## 4. Instalar

1. Copia `superRestaurant-1.0.0-setup.exe` a la PC.
2. Ejecútalo con doble clic. Marca «Crear un acceso directo en el escritorio» si el dueño lo quiere.
3. Instalación silenciosa para despliegues:

```bat
superRestaurant-1.0.0-setup.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG="%TEMP%\sr-install.log"
```

4. Verifica el layout al terminar:

```powershell
Test-Path C:\superRestaurant\app\current\local-host\dist\index.js
Test-Path C:\superRestaurant\runtime\node\node.exe
(Get-Item C:\superRestaurant\app\current).LinkType   # Junction
Test-Path C:\superRestaurant\data\config\install.json
```

5. Si reinstalas, el instalador conserva `data\`. Si desinstalas, `data\` también se conserva: haz un respaldo antes de cualquier mantenimiento mayor.

## 5. Primer arranque (una sola vez)

Doble clic en **Iniciar superRestaurant**. La ventana debe quedar abierta: es el supervisor. El primer arranque ejecuta, en orden:

1. crea `data\{pgdata,storage,config,logs,backups,ca}`;
2. genera la CA local y los certificados del servidor;
3. genera secretos (PostgreSQL, API, GoTrue, cursor de sync) y los cifra con DPAPI en `secrets.dat`;
4. ejecuta `initdb` y crea la base `superrestaurant`;
5. corre las migraciones de GoTrue y después **todas las migraciones de la aplicación**;
6. escribe `install.json` y renderiza `Caddyfile` desde la plantilla;
7. levanta PostgreSQL, GoTrue, API, web, KDS y Caddy bajo el supervisor.

**Tiempo esperado:** 12–17 s en el runner de CI (medido: 12 823 ms en el run 49183580224 y 16 680 ms en el 49206440588). En una PC modesta puede tardar hasta 90 s.

Checklist de aceptación:

```powershell
# 1. Estado del supervisor
& C:\superRestaurant\runtime\node\node.exe C:\superRestaurant\app\current\local-host\dist\index.js status

# 2. Página de estado: deben verse 6 servicios «En marcha»
Start-Process http://127.0.0.1:8440/estado

# 3. Salud del gateway (ignora el certificado propio)
curl.exe -k https://localhost:8444/auth/v1/health
```

Si `/estado` no llega a 6/6, revisa `data\logs\` en este orden: `postgres.log`, `gotrue.log`, `api.log`, `web.log`, `kds.log`, `caddy.log`. Los errores de arranque reales ya corregidos y su causa están en `m30-first-boot-fix-2026-12-13.md` §5–§13 (layout instalado, junction, `pg` hoisted, PostgreSQL como daemon, entorno único de GoTrue y `@swc/helpers`).

### 5.1. Certificado local

El gateway usa una CA propia (`data\ca\root.crt`). El navegador mostrará un aviso la primera vez.

- Opción rápida: **Avanzado → Continuar** en el navegador.
- Opción recomendada: instalar la CA en el almacén del usuario (no requiere administrador):

```powershell
certutil -user -addstore Root C:\superRestaurant\data\ca\root.crt
```

No desactives la validación TLS del navegador ni publiques los puertos.

## 6. Cuenta inicial y personal

En este build **no existe el asistente `/bienvenida`**. Para una instalación de producción, el alta inicial se hace con el procedimiento interno de aprovisionamiento que acompañe al release (pendiente de OL-30). Para instalaciones de prueba/CI existe `tools/release/seed-operable-local.mjs`, que crea un restaurante y un manager fijos de CI; **no lo uses en un restaurante real** porque sobrescribe nombres y credenciales.

Mientras OL-30 no esté en el paquete:

1. confirma por escrito con producto qué procedimiento de alta se autoriza;
2. crea la cuenta del dueño y la membresía con el rol correcto (`manager`/`owner`);
3. entrega la contraseña por un canal seguro y pide cambiarla al primer ingreso;
4. verifica el login real en `https://localhost:8443/login` antes de irte.

Roles y permisos se revalidan en el servidor; no los cambies por SQL sin autorización.

## 7. Operación diaria

| Acción | Cómo |
|---|---|
| Arrancar | **Iniciar superRestaurant**; deja la ventana abierta o minimizada. |
| Parar | **Detener superRestaurant** (señal de parada ordenada del supervisor). |
| Consultar | **Estado** o `http://127.0.0.1:8440/estado`. |
| Arranque al encender | `node app\current\local-host\dist\index.js autostart on` (agrega entrada en `shell:startup` y ajusta energía). |
| Desactivar arranque | `... autostart off`. |
| Reiniciar servicios | Botón **Reiniciar servicios** de `/estado` (pide confirmación). |

**No cierres la ventana del supervisor**: si se cierra, se detienen los servicios y la caja deja de responder. Para trabajo nocturno, configura `autostart on`.

## 8. Respaldos y restauración

### 8.1. Respaldo automático

- Hora por defecto: **03:00 local, si la PC y el supervisor están encendidos**.
- Retención: **14 respaldos diarios + 8 semanales** (política por defecto).
- Archivo: `data\backups\superrestaurant-AAAAMMDD-HHMMSS-daily.dump` (formato `pg_dump` custom).
- Motivos posibles: `daily`, `manual`, `pre-migrate`, `pre-update`.

### 8.2. Respaldo manual

Ejecuta **Respaldar.bat** en la carpeta de instalación (o `local-host backup`). El CLI imprime un JSON con `filename`, `path` y `sizeBytes`.

### 8.3. Restauración

1. Ejecuta **Restaurar.bat** en la carpeta de instalación; muestra los respaldos del más reciente al más antiguo.
2. Elige el número, escribe **SI** y confirma.
3. El sistema restaura dueños, privilegios y datos con `pg_restore --exit-on-error` sobre una base levantada.

**Advertencia:** restaurar reemplaza los datos actuales. Haz antes un respaldo manual del estado actual. La causa raíz de un restore fallido ya corregida (GoTrue 500 «relation users does not exist» por `--no-owner --no-privileges`) está documentada en `m32-chaos-2026-12-14.md`; no uses flags que quiten dueños/privilegios.

### 8.4. Copia externa

Copia `data\backups\*.dump` a una USB o a la nube al menos una vez por semana. Prueba una restauración en una PC de ensayo antes de confiar en el respaldo.

## 9. Actualización y rollback

El actualizador existe en el supervisor (`update.ts`): respaldo `pre-update` → parar servicios → preparar `app\<nueva>` → cambiar la junction → migrar → salud → si falla, vuelve a la versión anterior y restaura el respaldo.

Esta versión **no trae aún un `.bat` de actualización** en el paquete. Para aplicarla, el técnico debe:

1. tener la carpeta `app\<nueva-version>` ya copiada y verificada;
2. respaldar manualmente;
3. ejecutar `local-host update <nueva-version>` con la instalación detenida o dejar que el comando la detenga;
4. verificar `/estado` 6/6 y un cobro de prueba;
5. si el resultado es `rolled_back`, revisar el error y **no** forzar la junction a mano.

Nunca copies archivos sobre `app\current` ni borres la versión anterior hasta validar la nueva.

## 10. Diagnóstico y recolección de evidencia

- Logs: `data\logs\{postgres,gotrue,api,web,kds,caddy}.log`.
- Estado del supervisor: `local-host status` (JSON con `dataDir`, `running`, `version`).
- El archivo `Diagnostico.bat` existe en la carpeta de instalación, pero en este build invoca el comando `diagnose`, que **todavía no está implementado en el CLI**. No lo prometas como funcional: recoge manualmente una copia de `data\logs`, `data\config\install.json` **sin secretos** y el resultado de `/estado`.

Al escalar un incidente, adjunta:

1. hora exacta y zona horaria;
2. qué operación se estaba haciendo (cobro, corte, captura, entrega);
3. salida de `/estado` y `local-host status`;
4. los últimos 200 renglones de cada log relevante;
5. versión activa (`app\current`).

No incluyas `secrets.dat`, contraseñas, tokens ni datos personales completos.

## 11. Fallas conocidas y qué hacer

| Síntoma | Causa probable | Acción |
|---|---|---|
| `Execution of PostgreSQL by a user with administrative permissions is not permitted` | Se lanzó `postgres.exe` directo en vez de `pg_ctl` | Actualiza al build con PostgreSQL como daemon; no arranques `postgres.exe` a mano. |
| `/estado` se queda en 1–2 servicios y `gotrue.log` dice `API_EXTERNAL_URL missing value` | Entorno de GoTrue incompleto | Actualiza al build con `buildGotrueEnvironment()`; reinicia servicios. |
| `SYNC_CURSOR_SECRET_INVALID` en `api.log` | Falta el secreto de cursor o es corto | Reinstala/actualiza; `init` lo genera y el supervisor lo pasa a la API. |
| `Cannot find module '@swc/helpers/...'` en `web.log` | Next standalone mal copiado | Usa el bundle con `hoistNextStandaloneModules()`; reempaqueta, no copies `node_modules` a mano. |
| Aviso de certificado en el navegador | CA local no confiada | Instala `data\ca\root.crt` con `certutil -user -addstore Root`. |
| `EADDRINUSE` en 8440/8443/8444/8445 | Otro proceso ocupa el puerto | Libera el puerto o cambia los puertos en `install.json` con soporte de producto. |
| El cobro dice «Abre la caja para cobrar» | No hay turno/caja abiertos | Abre la caja con el fondo inicial. |
| El KDS no recibe comandas | Servicio `kds` caído o sesión sin sucursal | Revisa `/estado`, reinicia y vuelve a abrir la pantalla de cocina. |
| Disco casi lleno | Logs/respaldos acumulados | Mueve respaldos a USB; no borres `pgdata` ni la carpeta `data`. |

## 12. Seguridad operativa

- Todo escucha en loopback; no abras 8440/8443/8444/8445/9999/54322 en el firewall.
- El acceso remoto por túnel **no está configurado** en esta versión; no improvises uno.
- Los secretos viven cifrados en `data\config\secrets.dat` (DPAPI del usuario). No los copies a Git, chats ni correos.
- Cada usuario debe tener su cuenta; no compartas la del dueño.
- Antes de devolver la PC, cierra sesión en el navegador y verifica que `Detener` deja los servicios apagados.

## 13. Checklist de entrega al restaurante

- [ ] `setup.exe` instalado y acceso directo probado.
- [ ] Primer arranque < 90 s y `/estado` 6/6.
- [ ] CA instalada en el navegador del usuario.
- [ ] Cuenta del dueño y del personal creadas y probadas (procedimiento autorizado).
- [ ] Caja abierta con fondo, un cobro de prueba y corte X conciliado en 0.00.
- [ ] KDS abierto en la pantalla de cocina y una comanda movida a preparación/lista.
- [ ] Respaldo manual creado y copiado a USB.
- [ ] Fecha/hora y zona horaria de Windows correctas.
- [ ] Guía del dueño entregada (`docs/guias/dueño.md`).
- [ ] Contacto de soporte anotado en la guía.

## 14. Límites declarados de la versión 1.0

- Sin asistente de bienvenida (S3/OL-30 pendiente).
- Sin acceso remoto por Cloudflare ni Tailscale (OL-51/OL-53 pendientes).
- Sin app Android instalable final ni emparejamiento por QR en emulador (M-41/M-42 bloqueadas por emulador/túnel; lote H).
- Sin impresión ESC/POS ni Bluetooth; la impresión es la del navegador.
- Sin `Diagnostico.bat` funcional (comando `diagnose` pendiente).
- Migraciones pizza v2 del entorno **hospedado** siguen pendientes de aplicar en remoto; el paquete local no depende de ellas.
