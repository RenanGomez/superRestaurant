# Guía del dueño — superRestaurant 1.0

- Versión del producto: **1.0** (paquete local para Windows).
- Fecha de esta guía: 2026-12-14.
- Para quién: dueño, encargado y cajero del restaurante.
- Qué necesitas: la PC del restaurante encendida, el acceso directo **superRestaurant** y la cuenta que te entregó el técnico.

> Esta guía describe el paquete instalado que ya se probó en CI: instalación limpia, arranque de los seis servicios y una jornada completa (turno, captura, orden, cocina, cobro y corte). La evidencia está en `docs/agentic/ol-evidence/m30-first-boot-fix-2026-12-13.md`, `m31-operable-local-day-2026-12-13.md` y `m32-chaos-2026-12-14.md`.

## 1. Lo que tienes en la PC

superRestaurant corre **en tu propia computadora**. No necesita internet para vender: la base de datos, las cuentas y la caja viven en esa PC. Las demás pantallas (cocina, tablet, otra computadora) se conectan a la misma máquina.

![Pantalla principal del sistema](../agentic/visual-verify-r4/app-home-desktop.png)

*Captura del pase visual del 2026-12-01. La pantalla de inicio muestra las áreas de trabajo del restaurante.*

## 2. Encender y apagar

1. En el escritorio, abre **superRestaurant** (o el acceso **Iniciar superRestaurant** del menú de inicio).
2. Espera. La primera vez tarda hasta un minuto y medio; los días siguientes tarda unos segundos.
3. **No cierres la ventana negra** mientras trabajas: es el motor del sistema. Puedes minimizarla.
4. Para cerrar el día, usa el acceso **Detener superRestaurant**. No apagues la PC de golpe.

Si quieres que arranque solo al encender la PC, pídeselo al técnico: se activa con el comando `autostart on`.

## 3. Revisar que todo esté bien

Abre **Estado** (o entra a `http://127.0.0.1:8440/estado`). Debes ver:

- seis servicios **«En marcha»**;
- el **último respaldo** y su fecha;
- el **espacio en disco** disponible.

Si algo está en rojo, pulsa **Reiniciar servicios** y espera un momento. Si sigue igual, llama al técnico antes de cobrar.

## 4. Entrar a la caja

1. Abre el navegador en `https://localhost:8443`.
2. La primera vez puede aparecer un aviso de certificado. Es normal en una instalación local: elige **Avanzado** y **Continuar** (o pide al técnico que instale el certificado de la carpeta `data\ca`).
3. Escribe el **correo** y la **contraseña** que te dio el técnico y pulsa **Iniciar sesión**.

No compartas tu cuenta. Cada persona debe entrar con la suya para que las cancelaciones y cobros queden a su nombre.

## 5. Abrir el turno y la caja

1. Entra a **Caja**.
2. Cuenta el **fondo inicial** (el cambio con el que empiezas) y escríbelo.
3. Pulsa **Abrir caja**.

Hasta que la caja esté abierta no se puede cobrar. Si la caja anterior quedó cerrada, el corte sigue disponible en **Corte de caja**.

## 6. Tomar un pedido

1. Entra a **Captura telefónica** y elige el tipo: **Mostrador**, **Para llevar**, **Domicilio** o **Mesa**.
2. Busca al cliente por teléfono o créalo si es nuevo. Para domicilio, el sistema exige un cliente y una dirección con cobertura.
3. Agrega los productos. En pizza puedes elegir tamaño y **mitad y mitad**; usa la nota para instrucciones («sin cebolla», «bien cocida»).
4. Revisa el total y la entrega.
5. Pulsa **Convertir captura en orden**.

![Captura con el menú táctil](../agentic/visual-verify-r3/capture-active-desktop.png)

*Captura del pase visual del 2026-12-01: el menú táctil y el borrador del pedido.*

Un borrador **no es una orden** hasta que lo conviertes. Si cierras el navegador, el borrador se conserva en **Capturas abiertas** para que lo retomes.

## 7. Cocina

Al confirmar la orden, pulsa **Enviar a cocina**. La pantalla de cocina se abre en `https://localhost:8445` (o `https://localhost:8444/kds/`) y muestra solo los platillos de esa sucursal.

![Tablero de cocina](../agentic/visual-verify-r3/kds-board-desktop.png)

*Captura del pase visual: comandas de cocina. El cocinero mueve cada platillo a preparación y a listo.*

## 8. Entregas a domicilio

En **Entregas** se asignan, despachan y liquidan los pedidos a domicilio. El repartidor entra con su propia cuenta y ve únicamente sus entregas.

![Entregas del día](../agentic/visual-verify-r3/deliveries-desktop.png)

*Captura del pase visual: tablero de entregas por asignar, en ruta y entregadas.*

## 9. Cobrar

1. Desde la orden pulsa **Cobrar en caja**.
2. Elige el método: **Efectivo**, **Tarjeta** (terminal externa) o **Transferencia**.
3. En efectivo, escribe lo que recibiste; el sistema calcula el cambio con el total del servidor.
4. Confirma el cobro. Se genera el recibo y la venta queda en el corte.

Si te equivocas en el monto, no borres nada a mano: corrige con el procedimiento de cancelación o llama al encargado.

## 10. Cerrar el turno (corte)

1. Entra a **Corte de caja**.
2. Revisa el **Corte X**: ventas por método, propinas, fondo, esperado y movimientos.
3. Cuenta el efectivo físico y escríbelo.
4. Pulsa **Cerrar caja**. La diferencia debe quedar en **0.00** si todo cuadra; si no, escribe el motivo.
5. Guarda o imprime el corte para tu contabilidad.

El cierre **no borra** el historial: las ventas y los movimientos quedan guardados aunque cierres la caja.

## 11. Respaldos

- El sistema programa un **respaldo automático diario a las 03:00** (si la PC está encendida) en la carpeta `data\backups` de la instalación.
- Para hacer uno manual, abre la carpeta `C:\superRestaurant` y ejecuta **Respaldar.bat**. No borres ni muevas esa carpeta.
- Para recuperar un día anterior, abre la carpeta `C:\superRestaurant`, ejecuta **Restaurar.bat** y sigue las instrucciones; **reemplaza** los datos actuales, así que hazlo solo con el técnico o el encargado.

Copia los respaldos a una memoria USB o a la nube al menos una vez por semana.

## 12. Si algo falla

| Situación | Qué hacer |
|---|---|
| La caja no responde | Abre **Estado**, pulsa **Reiniciar servicios** y espera. |
| La pantalla de cocina no muestra comandas | Revisa que el servicio `kds` esté en verde; si no, reinicia y vuelve a abrir `https://localhost:8445`. |
| Se fue la luz o se apagó la PC | Enciende de nuevo, abre **superRestaurant**, entra a **Estado** y confirma los seis servicios. Las ventas ya cobradas están guardadas. |
| No puedes entrar | Verifica mayúsculas y la conexión local; si sigue, pide al técnico restablecer tu contraseña. |
| El sistema avisa de poco espacio | Llama al técnico para mover o limpiar respaldos; no borres `data`. |

**Regla de oro:** si no estás seguro, no borres la carpeta `data` ni los respaldos. Llama al técnico y conserva la PC encendida.

## 13. Qué incluye esta versión y qué no

Incluye: instalación en Windows, arranque local de los seis servicios, captura telefónica y de mostrador, mesas, cocina (KDS), entregas, caja con efectivo/tarjeta/transferencia, pagos divididos, corte X/Z, respaldo y restauración, y operación por el navegador de la PC (escritorio y ventana angosta).

Todavía **no** incluye en este paquete: el asistente de bienvenida para crear solo el restaurante (por eso la cuenta inicial la prepara el técnico), el acceso remoto por internet, la impresora Bluetooth y la app móvil instalable como APK terminada. Esas piezas están en el plan de cierre y no deben anunciarse como disponibles.

## 14. A quién llamar

- **Soporte técnico:** ____________________
- **Encargado del restaurante:** ____________________
- Al llamar, ten a la mano: la pantalla **Estado**, la versión que aparece en el pie de la página y el archivo más reciente de `data\logs`.
