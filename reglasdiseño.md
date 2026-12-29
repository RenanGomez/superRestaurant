# Guía de diseño UI/UX — superRestaurant

Estas reglas aplican a cualquier agente, asistente de IA o colaborador que cree, modifique, revise o refactorice interfaces del proyecto. Léelas antes de trabajar sobre cualquier pantalla y aplícalas junto con las instrucciones técnicas y de arquitectura del repositorio.

## 1. Objetivo

Construir un sistema comercial de gestión de restaurantes y punto de venta (POS) que sea moderno, profesional, compacto, coherente y eficiente.

Cada elemento debe justificar el espacio que ocupa. El objetivo no es únicamente mejorar la apariencia: es reducir la fricción, el tiempo de operación, los errores y la carga visual.

**Prioridades:** preservar la funcionalidad, facilitar la tarea del usuario, aprovechar el espacio y mantener la coherencia visual, en ese orden.

## 2. Distinguir el contexto de uso

| Criterio | Administración | Operación / POS |
| --- | --- | --- |
| Ejemplos | Clientes, productos, modificadores, inventario, configuración | Captura, mesas, caja, cobros, selección de ingredientes |
| Prioridad | Densidad, organización, precisión | Velocidad, reconocimiento y facilidad de selección |
| Controles | Compactos y proporcionados | Grandes, accesibles y fáciles de pulsar |
| Listados | Tablas, filtros, maestro-detalle | Tarjetas seleccionables cuando la tarea lo requiera |
| Imágenes | Miniaturas reconocibles | Fotografías grandes que faciliten identificar opciones |
| Acciones | Jerarquía clara y acciones secundarias agrupadas | Acción principal inmediata, clara y visible |
| Navegación | Acceso eficiente a configuraciones | Mínimo número de pasos y desplazamientos |

No utilices indiscriminadamente la misma densidad en ambos contextos. Una interfaz compacta no debe convertirse en una interfaz diminuta o incómoda de utilizar.

## 3. Optimización espacial

- Elimina espacios verticales y horizontales desperdiciados.
- Agrupa campos relacionados en filas o cuadrículas flexibles.
- Dimensiona cada campo según su contenido. Un código postal, una cantidad, un precio, un teléfono, un interior o una unidad no requieren el ancho completo de la pantalla.
- Reserva el espacio flexible para nombres, direcciones, descripciones y otros datos extensos.
- Evita filas con un único control pequeño y grandes áreas vacías.
- No extiendas botones por todo el ancho salvo que la tarea y el contexto táctil lo justifiquen.
- Reduce márgenes, paddings y separaciones excesivas. Usa la escala de espaciado existente.
- Evita tarjetas anidadas que no aporten una separación funcional.
- Reúne títulos, filtros, acciones y estados relacionados en encabezados o barras compactas.
- Prioriza una lectura eficiente sin convertir la página en una acumulación de elementos.
- Aprovecha el ancho de escritorio; adapta la distribución a tamaños menores sin recortar información, causar desbordamiento horizontal injustificado ni reducir excesivamente la legibilidad.
- Si existe mucho contenido, utiliza paginación, secciones plegables, pestañas o desplazamiento localizado en lugar de mostrarlo todo abierto.

Como referencia, en escritorio se pueden usar controles administrativos de 32–40 px de alto, filas de 40–52 px y separaciones de 8–16 px. No son medidas rígidas: utiliza los tokens existentes y respeta las necesidades de accesibilidad.

## 4. Jerarquía visual y contenido

- Distingue claramente el título de la vista, las secciones, los datos principales, los datos secundarios y las acciones.
- Utiliza tamaño, peso tipográfico, contraste y separación para construir jerarquía.
- Elimina encabezados duplicados, subtítulos que repiten el título, explicaciones obvias, badges decorativos y etiquetas que no ayudan a actuar.
- Conserva los datos, avisos y ayudas necesarios para comprender decisiones, errores y consecuencias.
- Traslada explicaciones secundarias a ayudas contextuales o tooltips cuando no sean necesarias de manera permanente.
- Haz visibles los estados operativos que requieren atención; no comuniques estados únicamente mediante color.
- No presentes identificadores técnicos como título principal si existe una fecha, nombre, folio legible, teléfono o dirección que permita reconocer mejor el registro.
- No inventes datos de ejemplo en interfaces conectadas a datos reales ni muestres información engañosa para completar espacios.

## 5. Identidad visual y componentes

Respeta el sistema de diseño y los componentes compartidos del proyecto. Si existe un token para una propiedad visual, úsalo antes de introducir valores aislados.

- Estética moderna, sobria, profesional y minimalista.
- Azul petróleo como color de acción principal (referencia visual: #00758E; prevalece el token existente).
- Superficies blancas y fondos gris azulado muy claro.
- Texto principal oscuro, texto secundario con contraste suficiente.
- Bordes finos, neutros y radios moderados.
- Sombras discretas, principalmente para menús, desplegables, paneles flotantes y modales.
- Iconografía lineal consistente; usa Lucide o la biblioteca ya adoptada.
- Colores semánticos consistentes: éxito, advertencia, pendiente, error e información.
- Evita gradientes, colores arbitrarios, tarjetas excesivas y efectos visuales que distraigan.
- Usa componentes compartidos para campos, tablas, botones, estados, menús, pestañas, miniaturas, selectores de cantidad y demás patrones recurrentes.
- No introduzcas dependencias nuevas si los componentes existentes permiten resolver correctamente la tarea.

## 6. Botones, acciones y navegación

- Define una acción principal por tarea o contexto y dale la mayor jerarquía visual.
- Usa acciones secundarias de estilo neutro o contorno; no todas deben competir con la principal.
- Agrupa acciones relacionadas y colócalas cerca del contenido al que afectan.
- Usa icono y texto para acciones operativas importantes, especialmente las que deben identificarse rápidamente.
- Para acciones convencionales como copiar, editar, cerrar, actualizar y eliminar, utiliza iconos compactos cuando su significado sea claro. Agrega etiqueta accesible y tooltip específico.
- Agrupa las acciones poco frecuentes en menús de tres puntos cuando sea apropiado. No escondas acciones de uso frecuente.
- Conserva las acciones existentes y sus efectos; no dejes controles decorativos o sin comportamiento.
- Muestra estados de carga, deshabilitado y confirmación según corresponda.
- Protege las acciones destructivas o irreversibles según los mecanismos existentes.
- No pierdas cambios pendientes al cambiar de pestaña, selección o vista; preserva el estado o utiliza el mecanismo existente de confirmación.

## 7. Formularios

- Diseña con cuadrículas adaptables y campos proporcionados, no con inputs que se expandan todos al máximo.
- Mantén etiquetas, valores, ayudas y errores claramente asociados.
- Usa grupos lógicos de campos: identidad, contacto, domicilio, precios, configuración, etc.
- Evita repetir títulos o explicaciones en cada registro.
- Utiliza áreas de texto con alturas iniciales razonables y posibilidad de expandirse cuando corresponda.
- Coloca opciones binarias juntas cuando estén relacionadas; conserva su significado y reglas.
- Diferencia campos editables, de solo lectura, deshabilitados, requeridos y con error.
- Coloca mensajes de validación cerca del campo afectado y conserva los errores generales que sean necesarios.
- No presupongas que un rediseño autoriza cambiar las reglas de guardado, validación, impuestos o cálculo.

Ejemplo de distribución de domicilio: etiqueta compacta, calle y número flexible e interior corto en una fila; colonia, código postal corto y localidad en otra; referencias en un área de texto compacta. Mantén acciones y estado de revisión asociados al domicilio correspondiente.

## 8. Tablas y listados

- Prefiere tablas o filas compactas cuando varios registros comparten la misma estructura.
- Evita una tarjeta alta e independiente por cada fila si no añade información útil.
- Ajusta columnas al contenido. Alinea importes a la derecha y utiliza formato monetario consistente.
- Emplea líneas divisorias sutiles y encabezados legibles.
- Usa badges compactos, con texto explícito, para estados.
- Comprueba que cada fila pueda identificarse inequívocamente.
- Ordena y pagina cuando el volumen de registros lo justifique; conserva los criterios existentes.
- Utiliza un conjunto de filtros coherente, sin repetir información en encabezados, resúmenes y columnas.
- Conserva acciones de uso frecuente accesibles en cada fila. Por ejemplo, en capturas abiertas, permite retomar y copiar el ID real de la orden; el tooltip de copiar debe decir «Copiar ID de orden».
- Si una orden o captura tiene fecha, cliente, teléfono o dirección, muestra los valores reales correspondientes, no palabras genéricas como «Teléfono» o «Dirección». Mantén los tipos de origen o cumplimiento cuando aporten contexto.
- Cuando falte un dato, usa un estado vacío explícito y discreto, sin inventarlo.
- Contempla los estados de carga, error, sin resultados y listas extensas.

## 9. Organización y navegación de vistas complejas

Elige el patrón que resuelva la tarea, no por decoración:

- **Maestro-detalle:** listado lateral con buscador; edición del elemento seleccionado en un panel principal. Útil para productos, modificadores y catálogos.
- **Pestañas:** configuraciones relacionadas que no necesitan mostrarse simultáneamente (por ejemplo, tamaños, grupos y receta).
- **Acordeones:** registros que se consultan o editan individualmente (por ejemplo, múltiples domicilios). El encabezado plegado debe mostrar datos suficientes para distinguirlos.
- **Panel lateral:** detalles, propiedades y acciones contextuales de un elemento seleccionado (por ejemplo, propiedades de una mesa en el editor de plano).
- **Modal:** tarea específica que requiere atención inmediata. No lo conviertas en una página interminable.
- **Desplegable de búsqueda:** resultados con nombre, datos identificativos, acciones directas y coincidencia destacada. Distingue clientes con el mismo teléfono; no asumas su identidad.

Evita mostrar simultáneamente todos los formularios expandidos. Mantén la navegación, el estado de selección, el contexto y los cambios pendientes.

## 10. Interfaces operativas / POS

Diseña pensando en una persona que atiende clientes rápidamente, posiblemente usando pantalla táctil.

- Los controles de interacción frecuente deben ser grandes y fáciles de identificar. Procura áreas táctiles de al menos 44 × 44 px con separación suficiente.
- Reduce clics y desplazamientos sin eliminar confirmaciones o validaciones necesarias.
- Las selecciones principales deben poder reconocerse por icono, fotografía y texto, no solo por color.
- Haz pulsable toda la tarjeta de selección cuando sea seguro y coherente; evita activar accidentalmente acciones anidadas.
- Usa fotografías grandes para productos, ingredientes, sabores y componentes, conservando su nombre y precio legibles.
- Representa una selección mediante borde o fondo destacado, marca de verificación y texto o cantidad cuando corresponda.
- Agrupa los controles de cantidad: menos, cantidad, más. Evita separar los dos botones en extremos opuestos de tarjetas anchas.
- En elementos no seleccionados que admiten cantidades, considera mostrar solo el botón de agregar y revelar el selector completo al elegirlos, siempre que respete la lógica existente.
- Si un grupo admite una sola opción, emplea selección exclusiva con una marca clara, no un selector de cantidad innecesario.
- Muestra cuántas opciones quedan disponibles, qué está incluido, qué tiene costo adicional y qué grupos obligatorios faltan, según sus reglas reales.
- Mantén visibles el total, la cantidad global y la acción principal mediante encabezados o pies fijos cuando resulte útil.
- Utiliza columnas y cuadrículas para presentar opciones y componentes en paralelo en pantallas amplias; adapta el diseño a pantallas estrechas y al contenido real.
- Si se requiere desplazamiento, mantén la acción principal accesible sin crear áreas de scroll confusas.
- Evita que todas las órdenes, categorías o modificadores aparezcan abiertos en una misma pantalla.
- Mantén la distinción entre selección, registro de cobro, confirmación y envío de orden.

Ejemplo de modal de paquete: encabezado con imagen y nombre; cuadrícula de ingredientes a la izquierda y componentes obligatorios agrupados a la derecha; progreso de configuración; nota de cocina compacta; pie fijo con cantidad, precio estimado y acción para agregar. La distribución debe adaptarse a productos sin componentes, productos con muchos grupos y resoluciones menores. No hardcodees un producto específico.

## 11. Imágenes y miniaturas

- Conserva las imágenes existentes de productos, categorías (si aplica), grupos, modificadores, ingredientes y demás entidades visuales.
- No elimines imágenes para ganar espacio.
- Conserva las miniaturas circulares existentes donde sean parte del patrón del proyecto.
- Usa miniaturas compactas en administración; fotografías más grandes y reconocibles en selección operativa.
- Mantén proporción, recorte y tamaño consistentes entre elementos equivalentes; evita deformarlas.
- Respeta los mecanismos y permisos para agregar, cambiar o quitar una imagen.
- Cuando no existe imagen, utiliza una inicial o icono de respaldo consistente.
- Reutiliza las imágenes reales del catálogo y los modificadores asociados. No inventes imágenes asignadas ni sustituyas datos existentes sin autorización.
- Evita cargar imágenes innecesariamente grandes o introducir problemas de rendimiento y desplazamientos de layout.

## 12. Accesibilidad, ergonomía y adaptación

- Conserva navegación por teclado, foco visible y orden lógico de tabulación.
- Utiliza elementos semánticos y nombres accesibles.
- No dependas solo del color, la posición o el hover para transmitir información importante.
- Mantén contraste, legibilidad y áreas táctiles suficientes. No reduzcas el tamaño del texto para resolver problemas de distribución.
- Permite cerrar los modales mediante los mecanismos existentes; gestiona el foco y respeta las confirmaciones de cambios pendientes.
- En búsqueda y autocompletado, contempla teclado, carga, ausencia de coincidencias, múltiples coincidencias y selección explícita.
- Comprueba encabezados, tablas, tarjetas y modales con textos largos, imágenes faltantes y cantidades variables de elementos.
- Evita solapamientos, recortes, controles inaccesibles y desbordamientos en pantalla.

## 13. Preservación de funcionalidad y alcance

El rediseño visual no autoriza cambios de negocio.

- Conserva reglas de precios, impuestos, descuentos, cantidades, límites, modificadores, estados y validaciones.
- Conserva permisos, reglas de sucursal, restricciones de conexión, sincronización, persistencia y flujos existentes.
- Reutiliza los datos, servicios y componentes actuales. No introduzcas datos ficticios o valores hardcodeados.
- Mantén todas las operaciones existentes aunque cambie su representación visual.
- No reemplaces un flujo completo ni introduzcas cambios de arquitectura ajenos al objetivo sin justificación.
- Si una mejora requiere cambiar un comportamiento de negocio o contrato de datos, sepárala de la mejora visual, explícalo y solicita autorización cuando corresponda.
- No agregues funcionalidades solo para llenar una propuesta visual.
- Si encuentras una limitación técnica o un comportamiento ambiguo, consúltalo o conserva la implementación actual; no inventes supuestos silenciosamente.

## 14. Metodología de trabajo

Antes de modificar una interfaz:

1. Inspecciona el código, los estilos, los componentes y la lógica funcional existentes.
2. Identifica la tarea principal, el tipo de usuario y las acciones más frecuentes.
3. Detecta desperdicios de espacio, jerarquías incorrectas, redundancias y problemas de navegación.
4. Determina si es una vista administrativa u operativa.
5. Propón una estructura coherente con los patrones ya adoptados en el proyecto.
6. Reutiliza componentes y tokens antes de crear otros.
7. Implementa la mejora sobre los componentes reales, conservando el comportamiento.
8. Verifica visual y funcionalmente el resultado.

No te limites a cambiar colores, bordes o tipografía si el problema principal es la distribución. No conviertas todas las pantallas al mismo patrón: el contenido y la tarea determinan la estructura.

## 15. Criterios de aceptación antes de entregar

- [ ] La acción principal se identifica de inmediato.
- [ ] Los campos y botones tienen tamaños proporcionales.
- [ ] No hay secciones redundantes ni espacio vacío injustificado.
- [ ] Se mantiene la información necesaria y la jerarquía visual.
- [ ] Las imágenes existentes se conservan y tienen tamaño adecuado al contexto.
- [ ] Los estados, errores y selecciones son claros.
- [ ] Todas las acciones mantienen su funcionamiento.
- [ ] Se conservan reglas de negocio, permisos, datos y mecanismos de guardado.
- [ ] Las listas extensas y los textos largos se comportan correctamente.
- [ ] La vista funciona en las resoluciones objetivo, sin recortes ni solapamientos.
- [ ] Los controles de interacción tienen foco accesible y áreas apropiadas.
- [ ] Se ejecutaron las verificaciones técnicas y funcionales pertinentes que permite el entorno.

Al entregar, informa brevemente qué se mejoró, qué decisiones de diseño se tomaron, qué comportamiento se conservó y qué se pudo verificar. Si algo no se verificó, dilo expresamente; no afirmes que una prueba pasó si no fue ejecutada.

## Principio final

El sistema debe sentirse como una aplicación comercial profesional y coherente de gestión de restaurantes, no como una colección de formularios genéricos.

**En administración: compactar sin perder claridad. En operación: simplificar sin perder control. En todo el sistema: preservar la funcionalidad y reducir el esfuerzo del usuario.**
