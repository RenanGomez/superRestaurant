# ola9-p1-fixes — hecha (reconstrucción de evidencia)

Cambios: no se escribió código nuevo. Se documenta la evidencia disponible de los dos P1 que el informe anterior atribuyó a una revisión de codex y que en realidad solo existen como commits «Coworker review» sin informe.
Archivos: `apps/web/src/lib/dashboard-today.ts` (commits `881021d0`, `43bdf9c0`), `apps/web/src/lib/dashboard-today.test.ts`.
Verificación:
```text
git show --stat 881021d0 -> 2 files changed, 19 insertions(+), 5 deletions(-)
git show --stat 43bdf9c0 -> 2 files changed, 5 insertions(+), 15 deletions(-)
git log --oneline origin/main..HEAD -> (vacío: ambos commits están en main)
```
Contenido de los P1 (leído del propio diff):
1. `881021d0` — el cliente comparaba `refundPendingMinor > 0` para elegir el texto; pasa a renderizar siempre el importe del servidor (`—` si `null`, `0.00` si cero). Prueba de regresión añadida.
2. `43bdf9c0` — con `cash === null` se pintaba una tarjeta «Caja esperada» vacía; ahora la métrica se omite del array y la prueba de importe oculto exige su ausencia.
Riesgos/pendientes: el informe de revisión que originó esos dos P1 no existe; `.agents/reports/web-review-r1.md` dice **APROBAR sin P1** y un P2 (resumen por segmento fuera de la ficha, abierto como `crm-profile-summary`). No se puede demostrar autoría ni alcance del hallazgo; solo el resultado en `main`, que es correcto y está cubierto por las pruebas de `dashboard-today`.
Notas: la suite de `apps/web` (`test`, `typecheck`, `lint`) se re-ejecutó en esta sesión y quedó en 0.
