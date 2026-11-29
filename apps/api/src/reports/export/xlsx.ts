import { PassThrough } from "node:stream";

import ExcelJS from "exceljs";
import type { BranchRangeSummaryV1 } from "@super-restaurant/shared-types";

type CellValue = string | number;

interface SheetSpec {
  readonly name: string;
  readonly rows: readonly (readonly CellValue[])[];
}

export const XLSX_STREAMING_ROW_THRESHOLD = 2_000;

const SUMMARY_METRIC_HEADERS = [
  "zona",
  "moneda",
  "ventas — importe (centavos)",
  "propinas — importe (centavos)",
  "propinas efectivo — importe (centavos)",
  "pagos",
  "ordenes pagadas",
  "ordenes pagadas — importe (centavos)",
  "ticket promedio — importe (centavos)",
] as const;

const RESUMEN_HEADER = ["desde", "hasta", ...SUMMARY_METRIC_HEADERS] as const;
const POR_DIA_HEADER = ["fecha", ...SUMMARY_METRIC_HEADERS] as const;
const CANALES_HEADER = ["fecha", "canal", "moneda", "importe (centavos)", "propina — importe (centavos)", "pagos"] as const;
const METODOS_HEADER = ["fecha", "metodo", "moneda", "importe (centavos)", "propina — importe (centavos)", "pagos"] as const;
const TURNOS_HEADER = ["fecha", "turno", "zona", "cajas", "nombre", "estado", "abierto", "cerrado"] as const;
const MOVIMIENTOS_HEADER = [
  "fecha",
  "tipo",
  "zona",
  "moneda",
  "importe (centavos)",
  "conteo",
  "caja",
  "direccion",
] as const;

export function countRangeXlsxRows(summary: BranchRangeSummaryV1): number {
  let total = 6; // 6 header rows
  total += 1; // Resumen data row
  total += summary.days.length; // Por día
  for (const day of summary.days) {
    for (const channel of day.salesByChannel) {
      if (channel.paymentCount > 0) total += 1;
    }
    for (const method of day.salesByMethod) {
      if (method.paymentCount > 0) total += 1;
    }
    total += day.shifts.length;
    for (const shift of day.shifts) {
      for (const register of shift.registers) {
        total += register.movements.length;
      }
    }
  }
  return total;
}

export async function serializeRangeXlsx(summary: BranchRangeSummaryV1): Promise<Buffer> {
  const sheets = buildRangeSheets(summary);
  const totalRows = sheets.reduce((sum, sheet) => sum + sheet.rows.length, 0);
  if (totalRows > XLSX_STREAMING_ROW_THRESHOLD) {
    return writeStreaming(sheets);
  }
  return writeBuffered(sheets);
}

function buildRangeSheets(summary: BranchRangeSummaryV1): readonly SheetSpec[] {
  const resumenRows: (readonly CellValue[])[] = [
    RESUMEN_HEADER,
    [
      summary.from,
      summary.to,
      summary.timeZone,
      summary.currency,
      summary.totals.salesMinor,
      summary.totals.tipsMinor,
      summary.totals.cashTipsMinor,
      summary.totals.paymentCount,
      summary.totals.ordersPaid,
      summary.totals.ordersPaidAmountMinor,
      summary.totals.averageMinor ?? "",
    ],
  ];

  const porDiaRows: (readonly CellValue[])[] = [POR_DIA_HEADER];
  const canalesRows: (readonly CellValue[])[] = [CANALES_HEADER];
  const metodosRows: (readonly CellValue[])[] = [METODOS_HEADER];
  const turnosRows: (readonly CellValue[])[] = [TURNOS_HEADER];
  const movimientosRows: (readonly CellValue[])[] = [MOVIMIENTOS_HEADER];

  for (const day of summary.days) {
    porDiaRows.push([
      day.date,
      day.timeZone,
      day.currency,
      day.totals.salesMinor,
      day.totals.tipsMinor,
      day.totals.cashTipsMinor,
      day.totals.paymentCount,
      day.ordersPaid.count,
      day.ordersPaid.amountMinor,
      day.ordersPaid.averageMinor ?? "",
    ]);

    for (const row of day.salesByChannel) {
      if (row.paymentCount > 0) {
        canalesRows.push([day.date, row.channel, day.currency, row.amountMinor, row.tipMinor, row.paymentCount]);
      }
    }

    for (const row of day.salesByMethod) {
      if (row.paymentCount > 0) {
        metodosRows.push([day.date, row.method, day.currency, row.amountMinor, row.tipMinor, row.paymentCount]);
      }
    }

    for (const shift of day.shifts) {
      turnosRows.push([
        day.date,
        shift.shiftId,
        day.timeZone,
        shift.registers.length,
        shift.name,
        shift.status,
        shift.openedAt,
        shift.closedAt ?? "",
      ]);
      for (const register of shift.registers) {
        for (const movement of register.movements) {
          movimientosRows.push([
            day.date,
            movement.type,
            day.timeZone,
            day.currency,
            movement.amountMinor,
            movement.count,
            register.registerId,
            movement.direction,
          ]);
        }
      }
    }
  }

  return [
    { name: "Resumen", rows: resumenRows },
    { name: "Por día", rows: porDiaRows },
    { name: "Canales", rows: canalesRows },
    { name: "Métodos", rows: metodosRows },
    { name: "Turnos", rows: turnosRows },
    { name: "Movimientos", rows: movimientosRows },
  ];
}

async function writeBuffered(sheets: readonly SheetSpec[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  for (const spec of sheets) {
    const sheet = workbook.addWorksheet(spec.name);
    for (const row of spec.rows) {
      sheet.addRow([...row]);
    }
  }
  const data = await workbook.xlsx.writeBuffer();
  return Buffer.isBuffer(data) ? data : Buffer.from(data);
}

async function writeStreaming(sheets: readonly SheetSpec[]): Promise<Buffer> {
  const output = new PassThrough();
  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => {
    output.on("data", (chunk: Buffer | Uint8Array) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    output.on("end", () => resolve(Buffer.concat(chunks)));
    output.on("error", reject);
  });

  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: output });
  for (const spec of sheets) {
    const sheet = workbook.addWorksheet(spec.name);
    for (const row of spec.rows) {
      sheet.addRow([...row]).commit();
    }
    sheet.commit();
  }
  const [, buffer] = await Promise.all([workbook.commit(), finished]);
  return buffer;
}
