# Auditoría de seguridad — cierre MVP 1.0 (M-53)

- Fecha: 2026-12-12 (America/Phoenix).
- Unidad: M-53 (W5, nivel A) — RBAC, sanitización, secretos y dependencias.
- Alcance: `apps/api`, `apps/web`, `apps/kds`, `apps/mobile`, `packages/*`, `supabase/migrations`, configuración de workspace y lockfile.
- Regla aplicada: todo lo que se declara «ok» viene de una corrida de esta sesión; lo que no se pudo verificar se declara como límite o deuda, no como verde.
- Sin migración remota, sin credenciales nuevas, sin push.

## 1. Resumen

| Área | Resultado | Evidencia |
|---|---|---|
| RBAC y autorización | Sin hallazgos nuevos | Matriz v1 exacta y congelada, guard global, permisos revalidados en SQL; suites verdes |
| Sanitización y validación | Sin hallazgos nuevos | Controladores reciben `unknown`, parsers fail-closed, SQL parametrizado, sin `alert/confirm/prompt`, sin `dangerouslySetInnerHTML` ni `eval` |
| Secretos | Sin secretos versionados | `git grep` sin claves reales; sólo fixtures de prueba y `.env.example` |
| Dependencias | **Críticos cerrados**; quedan 3 altos y 8 moderados de tooling | `pnpm audit --prod`: 6 críticos → 0 |

## 2. RBAC y autorización

- La matriz vive en `packages/shared-types/src/index.ts`: `RBAC_ROLE_PERMISSIONS_V1` es un objeto congelado con los ocho roles canónicos; `owner`/`admin` reciben todos los permisos y el resto mínimos explícitos (p. ej. `courier` sólo `branch.select`, `deliveries.read`, `deliveries.update.own`). `rolesGrantPermission` rechaza entrada malformada, duplicada o hostil de forma fail-closed.
- `apps/api/src/auth/rbac-policy.ts` reexporta la matriz sin duplicarla; `rbac-policy.test.ts` verifica conjunto exacto, congelado, sin herencia implícita y combinación de roles.
- `SupabaseAuthGuard` está registrado como `APP_GUARD` global en `apps/api/src/app.module.ts`; `authentication.ts` exige `Bearer`, verifica el token con el verificador de Supabase y normaliza el principal. Los permisos se vuelven a validar del lado servidor y, en las escrituras críticas, dentro de las funciones SQL `security definer` con `app_api` como único rol con `EXECUTE`.
- Los controladores no confían en roles del cliente: reciben `unknown` y delegan en servicios que parsean el comando y comprueban el principal (ej. `customer-consents.controller.ts` y `customer-consents.ts`).
- Pruebas de esta corrida: suite global `pnpm test` 15/15 paquetes verde, incluida `auth/rbac-policy.test.js`, `auth/authentication.test.js` (25/25 en M-50), `auth/membership-authorization.test.js` y `deliveries-privacy.test.js`.

**Hallazgos:** ninguno nuevo. El limitador de tasa por proceso y la readiness sin Auth siguen como deuda P3 ya registrada.

## 3. Sanitización y validación

- 27 controladores; los cuerpos, query y params llegan como `unknown` y pasan por parsers fail-closed de `packages/shared-types` antes de tocar la base (`parseCustomerConsentsQueryV1`, `parseRecordCustomerConsentCommandV1`, etc.). Los resultados de la base también se re-parsean y se comparan con el scope pedido.
- SQL de runtime parametrizado (`$1`, `$2`); las plantillas con interpolación viven en herramientas de verificación/operaciones con valores constantes o generados, no en rutas HTTP.
- Límite de cuerpo JSON explícito de 3 MB en `apps/api/src/app-setup.ts`, con revalidación por ruta.
- `git grep` sobre `apps/**` y `packages/**`: sin `window.alert/confirm/prompt` nativos, sin `dangerouslySetInnerHTML`, sin `eval` ni `new Function` en API/dominio.
- El log de acceso sólo emite `correlationId`, scope validado como UUID, método, estado y latencia; no registra `secret`, credenciales ni payloads personales (verificado en M-51).

**Hallazgos:** ninguno nuevo.

## 4. Secretos

- `git grep` sobre archivos versionados con patrones `sb_secret_`, `service_role`, URL PostgreSQL con credenciales, claves AWS/GitHub/Slack/Stripe y bloques `PRIVATE KEY`: **sin secretos reales**. Sólo aparecen fixtures de prueba (`sb_secret_private-test-key`, `sb_secret_should_be_ignored`) y menciones al rol `service_role` en migraciones, pruebas y documentos.
- Los únicos `.env` versionados son `.env.example` / `.env.tenancy.example`.
- Existe `.env.adr010.local` en el workspace local, ignorado por `.gitignore` (`.env.*`), con credenciales reales de desarrollo. No está versionado ni en el historial (`git log --all -- .env.adr010.local` sin resultados). Deuda P3: moverlo al gestor de secretos del proyecto y no compartirlo.

**Hallazgos:** ninguno versionado. Riesgo local documentado como deuda.

## 5. Dependencias

Comando: `pnpm audit --prod --json` (antes y después) y `pnpm audit --json` para el árbol completo.

| Métrica | Antes | Después |
|---|---:|---:|
| Críticos (producción) | 6 | **0** |
| Altos (producción) | 29 | 3 |
| Moderados (producción) | 30 | 8 |
| Bajos (producción) | 9 | 0 |
| Avisos únicos (producción) | 74 | 11 |
| Críticos (árbol completo) | 6 | **0** |

### 5.1 Cerrado en esta unidad

- `apps/web`: `next` 16.3.3 → **16.4.5** (cierra tres RCE críticos de Next y sus avisos altos/moderados asociados).
- `pnpm-workspace.yaml` → `overrides` (pnpm 11 ya no lee `pnpm.overrides` de `package.json`):
  - `proxy-addr` **2.0.8** (crítico: spoofing de IP en Express).
  - `cross-spawn` **7.1.1** (crítico: inyección de comandos en Windows) y `shell-quote` **1.11.0** (crítico: inyección en `quote()`), ambos en tooling de desarrollo.
  - `body-parser` **2.4.0**, `compression` **1.8.2**, `multer` **2.5.0**, `qs` **6.16.1**, `engine.io` **6.6.13**, `ws` **8.23.0/7.5.14**, `unzipper` **0.12.5** (altos de runtime API/WebSocket/exportación).
  - `node-forge` **1.4.4**, `sharp` **0.35.5**, `source-map-js` **1.2.2**.
- Verificación del lockfile: `body-parser@2.4.0`, `engine.io@6.6.13`, `next@16.4.5`, `proxy-addr@2.0.8`, `unzipper@0.12.5`, `ws@8.23.0`.

### 5.2 Pendiente (deuda documentada)

- **P2 — `zod` y `brace-expansion` altos en el CLI de Expo** (`apps/mobile`, tooling de build; no se ejecuta en el servidor). `zod` instalado es 3.25.76 y el parche publicado es 4.6.6 (salto de major); `brace-expansion` requiere salto de major dentro de glob/minimatch de Expo. Acción: subir el SDK de Expo o aplicar overrides con prueba de `expo export`. No bloquea el runtime del MVP.
- **P3 — `glob` y `uuid` moderados dentro de `exceljs`** (exportación de reportes). Acción: actualizar `exceljs` cuando publique versiones compatibles o evaluar override con pruebas de exportación.
- **P3 — `terser`, `minimatch` y `vite` moderados** en tooling (Metro/Expo y Vite del KDS); no afectan el bundle servido en producción.
- En el árbol completo quedan 1 bajo y 4 avisos de `vite` (servidor de desarrollo del KDS); se reevalúan al subir Vite.

## 6. Corridas de esta unidad

Todas desde la raíz del repo, Node 24.19.0 / pnpm 11.19.0:

| Comando | Resultado |
|---|---|
| `pnpm install` | exit 0 (`Done in 57.2s`) |
| `pnpm audit --prod` | 0 críticos, 3 altos, 8 moderados (antes: 6/29/30) |
| `pnpm audit` | 0 críticos, 4 altos, 12 moderados (antes: 6/30/34) |
| `pnpm typecheck` | 15/15 tareas, exit 0 |
| `pnpm test` | 15/15 paquetes, exit 0 (incluye API, web, KDS, mobile y local-host) |
| `pnpm turbo run lint` | 11/11 tareas, exit 0 |
| `pnpm --filter @super-restaurant/web build` | exit 0 (Next 16.4.5) |
| `pnpm --filter @super-restaurant/api build` | exit 0 |
| `pnpm --filter @super-restaurant/kds build` | exit 0 |
| `pnpm --filter @super-restaurant/kds test` | 10/10 |
| `pnpm --filter @super-restaurant/mobile test` | 6/6 en la última suite; cadena completa exit 0 |

## 7. Límites y riesgos residuales

- No se repitió la corrida E2E de navegador (`M-10`/`M-11`) por B-3 (PostgreSQL desechable inestable en esta máquina). El bump de Next se verificó con build, typecheck, lint y la suite web, no con navegador real.
- La revisión cruzada se hizo sobre el diff por el mismo motor en esta sesión; no hubo una segunda sesión DeepSeek independiente. Queda como deuda de revisión cruzada, igual que en M-20/M-21/M-24/M-50/M-51/M-52.
- El limitador de tasa es por proceso; multi-réplica requiere almacén compartido.
- La auditoría es de código y dependencias; no incluye pentest dinámico ni revisión de la configuración del Supabase remoto.
