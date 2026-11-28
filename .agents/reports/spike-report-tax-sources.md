# Informe spike-report-tax-sources

Documento creado: `docs/architecture/report-tax-sources.md`. Estado: completado (sin commit/push ni cambios de código).

```text
$ git grep -n -E "discount|descuento|cortes|courtesy|\bcomp\b|tax_minor|taxMinor" -- supabase/migrations
(salida vacía, exit code 1)
$ git grep -n -i -E "cortes|courtesy|\bcomp\b|comped|complimentary" -- packages/domain/src packages/shared-types/src apps/api/src supabase/migrations ':!*test*'
(salida vacía, exit code 1)
$ git grep -n -E "taxId|taxRuleVersion|inclusion|lineDiscount|orderDiscount" -- supabase/tests apps/api/src/persistence
apps/api/src/persistence/order-persistence-codec.ts:86-90,151,170,256,278,410,420,545-555 (codec opcional sin reason)
apps/api/src/persistence/order-persistence-codec.test.ts:98-105 (único fixture con snapshot.tax y lineDiscount)
```

Veredicto: faltan datos — se abre `adr-015-fiscal-tax-report` y `rep-gross-net-tax` no se implementa en esta etapa.
