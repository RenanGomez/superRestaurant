# Brief m4-adr-014-exports (nivel D, escritor: dsh)

Trabajas en un worktree (rama `harness/m4-adr-014-exports`). No hagas commit ni push. Escribes **un solo documento**: `docs/adr/ADR-014.md`. No toques código, `package.json` ni migraciones.

Tu mensaje final **es** el informe (se guarda tal cual): máximo 15 líneas, con la verificación y un bloque de salida real. El documento va al archivo, no al informe.

## Objetivo

ADR-014: cómo se exportan los reportes del POS (CSV, XLSX, PDF) sin meter dependencias a lo loco y sin romper la regla de que el servidor es la autoridad del número.

## Archivo

`docs/adr/ADR-014.md`. Es el siguiente número libre (el anterior es `docs/adr/ADR-013.md`, inventorío: 001, 002, 004–007, 010–013).

## Contenido obligatorio

Copia la estructura de `docs/adr/ADR-013.md` (encabezado con Estado / Ámbito / Sustituye a, y secciones 1 Contexto, 2 Decisión, 3 Consecuencias, 4 Invariantes y verificación, 5 Alternativas descartadas). Español, sin emojis, sin UUIDs, markdown plano.

- **Estado**: `propuesta (orquestador autónomo, plan docs/plans/plan-2026-11-27-ola6-compras-m4.md, 2026-11-27)`. Ámbito: `apps/api` (endpoint de exportación), `apps/web` (botón de descarga), `docs/architecture/metrics-catalog.md`.

### 1. Contexto

Los reportes ya existen como contratos (`BranchDaySummaryV1` en `packages/shared-types/src/reports.ts`: totales, canales, métodos, movimientos, turnos y caja por sucursal) y el servidor calcula el número. Falta exportarlos. Restricciones reales del repo: TypeScript estricto, pnpm workspaces, monorepo pequeño, nada de cálculo en cliente (AGENTS §15), reportes grandes que no deben cargarse enteros en memoria del navegador, y el despliegue web es Next.js en Node.

Antes de escribir, verifica con dos o tres comandos y cita la salida: `grep -rn "xlsx\|pdfkit\|papaparse\|exceljs" package.json apps/*/package.json packages/*/package.json` (debe salir vacío o casi) y `grep -n "BranchDaySummaryV1" packages/shared-types/src/reports.ts`.

### 2. Decisión (estas cuatro, no otras)

1. **CSV nativo, cero dependencias.** Se genera en el API con un serializador propio (RFC 4180: comillas dobles escapadas, `\r\n`, BOM UTF-8 opcional por compatibilidad con Excel). Motivo: el formato es trivial, auditable y no justifica una dependencia; y evita el riesgo de que la librería reformatee importes.
2. **XLSX con una sola dependencia.** Se elige `exceljs` (o `xlsx`/SheetJS) con un motivo explícito: necesitamos más de una hoja (resumen, canales, métodos, movimientos, turnos), formato de moneda entero y anchos de columna; escribirlo a mano (ZIP + XML) es más código y más riesgo que la dependencia. La comparación con la alternativa descartada va en la sección 5, con el criterio real (licencia, mantenimiento, tamaño del bundle, escritura en streaming).
3. **PDF con una sola dependencia.** Se elige `pdfkit` (o `@react-pdf/renderer` si prefieres justificar otra) con el motivo: documento imprimible de una sola sucursal y un solo día, sin plantillas HTML ni navegador headless en el servidor. Queda prohibido generar PDF con un navegador headless o con un servicio externo.
4. **El streaming es del servidor, no del cliente.** Ningún endpoint devuelve JSON completo de más de un umbral; el export se escribe como stream `text/csv` / `application/vnd...` con `Content-Disposition: attachment`. El cliente solo descarga; nunca recalcula totales.

### 3. Límites (tabla o lista, con números)

- Tamaño máximo de un export (p. ej. 50 000 filas o 20 MB), y qué responde el API al superarlo (`413` con código propio o `202` + job, elige uno y justifícalo).
- Memoria: streaming obligatorio por encima de N filas; el buffer completo se permite solo por debajo.
- Tiempo máximo y qué pasa si el rango de fechas cruza más de un turno o un cambio de horario: el corte es `restaurant.time_zone` del servidor, y el CSV lleva la zona y el rango en la cabecera del archivo.
- Qué columnas son enteros en unidad menor y cómo se formatean (sin floats, sin símbolo de moneda dentro del número; moneda en columna aparte).

### 4. Invariantes y verificación

Cinco invariantes comprobables (el número del archivo = el del servidor; mismo rango y zona = mismo total; ninguna celda con `NaN`/`Infinity`/float; el nombre del archivo incluye sucursal, rango y marca de tiempo; el export no cambia datos ni abre transacción de escritura). Y qué prueba lo cubrirá (`api/test` de contrato del CSV: cabecera, escape de comillas, acentos, importes negativos; comparación total del CSV contra `BranchDaySummaryV1`).

### 5. Alternativas descartadas (con el motivo)

Al menos: (a) exportar desde el navegador con `Blob` (rompe el límite de memoria y duplica el cálculo); (b) una librería CSV genérica (dependencia innecesaria para RFC 4180); (c) HTML→PDF con navegador headless (peso y superficie de ataque en el servidor); (d) generar XLSX a mano (ZIP+XML propio); (e) dejar el export para la app de escritorio (fuera de alcance del producto web).

## Reglas de calidad

- Cada afirmación técnica se apoya en algo leído en el repo: cita `archivo:línea` en la sección 1 y en el límite de columnas. Si no puedes comprobar un dato (p. ej. tamaño del bundle de una librería), escribe «no verificado» y no lo inventes.
- No añadas dependencias a ningún `package.json`: el ADR las elige, no las instala.
- Nada de promesas de fecha; el trabajo de implementación va como «tarea de la Ola 7».

## Hecho cuando

`docs/adr/ADR-014.md` existe y contiene las cinco secciones, las cuatro decisiones, la tabla de límites con números, cinco invariantes y cinco alternativas. Verifica y pega la salida real de:

```
git status --short
git diff --stat
Select-String -Path docs/adr/ADR-014.md -Pattern '^## ' 
```
