# Brief rev-spike-report-tax-sources (nivel B, revisor: dsh, SOLO LECTURA)

No edites ningún archivo de producto. No commit, no push, no PR, no Supabase.

Revisa el diff del PR **#168** (`git diff main...harness/spike-report-tax-sources`), que añade `docs/architecture/report-tax-sources.md` y su informe. Lo escribió **gemini**; tu revisión es la de otra familia.

## Qué compruebas

1. **Cada cita `archivo:línea` existe y dice lo que el documento afirma.** Muestrea al menos diez, incluidas: `packages/domain/src/order-totals.ts:74-87,133,288-305`, `apps/api/src/persistence/order-persistence-codec.ts:86-97,151,170,256,278,405-456,579-604`, `supabase/migrations/20261123000500_...:121-140,519-538`, `packages/shared-types/src/orders.ts:388,685-700`, `apps/api/src/orders.ts:1043,1077`.
2. **El payload JSON de ejemplo** (sección 4) sale de verdad de `apps/api/src/persistence/order-persistence-codec.test.ts:77-111`; compáralo campo a campo y señala cualquier invento.
3. **El veredicto** («faltan datos») está sostenido por la evidencia: si algún dato que el documento da por ausente **sí** existe en el repo (descuentos persistidos, cortesías, impuesto congelado por línea), es un hallazgo P1 del documento.
4. **Nada de código ni de esquema** se modificó en el PR.

## Salida

Informe en `.agents/reports/rev-spike-report-tax-sources.md`, **máximo 15 líneas**:

```
VEREDICTO: APROBAR | APROBAR CON CAMBIOS | RECHAZAR
P1: <lista o "ninguno">
P2/P3: <lista o "ninguno">
EVIDENCIA: <bloque ``` con los `rg`/`Select-String` usados y su salida real>
```

Si una cita está desviada por una o dos líneas, es P3 (corregible en el mismo commit); si afirma algo falso sobre el producto, P1.
