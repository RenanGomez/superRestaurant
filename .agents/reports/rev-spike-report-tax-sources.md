VEREDICTO: RECHAZAR
P1: La sección 5 afirma que falta la regla de interacción entre descuento de orden e impuestos; dominio calcula el impuesto y después distribuye el descuento con una estrategia explícita.
P2/P3: El informe del autor presenta líneas resumidas como salida literal de `git grep`. El JSON coincide con el fixture y el codec; no detecté campos inventados.
P2/P3: El diff solo añade el documento y el informe. NO VERIFICADO: todas las citas; se revisaron más de diez. NO VERIFICADO: guardar el informe solicitado; el sistema de archivos está en solo lectura.
EVIDENCIA:
```text
> rg -n 'ORDER_DISCOUNT_ALLOCATION_STRATEGY|calculateTax\(|allocateOrderDiscount\(' packages/domain/src/order-totals.ts
82:export const ORDER_DISCOUNT_ALLOCATION_STRATEGY = "largest-remainder-post-tax-line-total-v1";
220:  const { taxableAmount, taxAmount, total } = calculateTax(subtotalBeforeTax, snapshot.tax);
263:  const allocatedOrderDiscounts = allocateOrderDiscount(orderDiscount, calculatedItems, input.orderDiscount?.allocationStrategy);
> git grep -n -E 'taxId|taxRuleVersion|inclusion|lineDiscount|orderDiscount' -- supabase/tests apps/api/src/persistence | Select-Object -First 3
apps/api/src/persistence/order-persistence-codec.test.ts:98:        taxId: "tax-iva",
apps/api/src/persistence/order-persistence-codec.test.ts:100:        taxRuleVersion: "iva-v1",
apps/api/src/persistence/order-persistence-codec.test.ts:102:        inclusion: "excluded",
```