VEREDICTO: CORREGIR

- **P2** `docs/runbooks/guia-de-pruebas-operador.md:379`: el arnés crea actores en un clúster desechable con tokens de prueba; la guía no proporciona una cuenta autenticable por navegador para guardar la sesión.
- **P2** `apps/web/e2e/visual/dashboard.spec.ts:219`: falta comprobar la ruta final de inventario; una redirección a otra página con pestaña «Compras» podría pasar.
- **Verificación:** revisión estática; no ejecuté E2E ni typecheck.
```text
> rg -n '^## 10\.' AGENTS.md
225:## 10. Multi-restaurante, sucursales y autorización
```
- **NO VERIFICADO:** plantilla de informe en §10: esa sección trata aislamiento y autorización.
- **Informe no guardado:** el entorno permite solo lectura; no pude crear `.agents/reports/rev-rbac-fixture.md`.