**VEREDICTO: BLOQUEADO para revisión** por dependencias no disponibles; implementación y pruebas añadidas, sin commit.

Cambios: contrato y redacción por rol en shared-types y API; guiones y nota accesible en web. Se modificaron siete archivos del alcance.

```text
pnpm --filter @super-restaurant/shared-types build
[WARN] GET https://registry.npmjs.org/eslint/-/eslint-10.9.0.tgz error (ECONNREFUSED). Will retry in 10 seconds. 2 retries left.
pnpm --filter @super-restaurant/shared-types test
[WARN] GET https://registry.npmjs.org/typescript/-/typescript-6.0.3.tgz error (ECONNREFUSED). Will retry in 10 seconds. 2 retries left.
```

Ambos comandos se interrumpieron durante la restauración de dependencias. **NO VERIFICADO:** las ocho puertas restantes, HTTP real y navegador; CodeGraph no está disponible. Riesgo: el parser anterior rechaza claves adicionales, por lo que la compatibilidad con clientes viejos no está demostrada.