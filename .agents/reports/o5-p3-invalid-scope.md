Estado: implementación entregada para revisión; nivel B.
Cambio: INVALID_SCOPE tiene código propio y rechazo terminal; los otros códigos conservan su mapeo.
Prueba: añadida y registrada para códigos y exclusión de revocación y reintento.
Verificación:
```text
pnpm --filter @super-restaurant/shared-types run build
[ERR_PNPM_META_FETCH_FAIL] GET https://registry.npmjs.org/pnpm: fetch failed
[WARN] GET https://registry.npmjs.org/@eslint/js/-/js-10.0.1.tgz error (ECONNREFUSED). Will retry in 10 seconds. 2 retries left.
```
NO VERIFICADO: build interrumpido tras reintentos; typecheck, lint y test fallaron durante instalación automática; hubo conflictos EBUSY/EEXIST entre instalaciones simultáneas.
Desviaciones: CodeGraph no disponible; inspección manual dirigida. El orquestador debe ejecutar las puertas pendientes.
