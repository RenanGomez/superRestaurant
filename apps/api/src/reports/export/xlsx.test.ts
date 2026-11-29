import assert from "node:assert/strict";
import test from "node:test";

import ExcelJS from "exceljs";
import { parseBranchRangeSummaryV1, type BranchRangeSummaryV1 } from "@super-restaurant/shared-types";

import { rangeSummaryRows } from "./csv.js";
import { countRangeXlsxRows, serializeRangeXlsx, XLSX_STREAMING_ROW_THRESHOLD } from "./xlsx.js";

const restaurantId = "1e37ae13-8507-484c-969f-2176f77b7000";
const branchId = "23723e10-c0bf-49fd-9363-4f0e2c60e955";
const shift1 = "3f0c1b8e-1111-4aaa-9bbb-000000000001";
const register1 = "3f0c1b8e-1111-4aaa-9bbb-000000000002";
const session1 = "3f0c1b8e-1111-4aaa-9bbb-000000000004";
const cashier1 = "3f0c1b8e-1111-4aaa-9bbb-000000000006";
const shift2 = "3f0c1b8e-1111-4aaa-9bbb-000000000008";
const register2 = "3f0c1b8e-1111-4aaa-9bbb-000000000009";
const session2 = "3f0c1b8e-1111-4aaa-9bbb-000000000010";
const cashier2 = "3f0c1b8e-1111-4aaa-9bbb-000000000011";
const zero = { amountMinor: 0, paymentCount: 0, tipMinor: 0 };

function twoDaySummary(): BranchRangeSummaryV1 {
  const raw = {
    schemaVersion: 1,
    scope: { restaurantId, branchId },
    from: "2026-10-05",
    to: "2026-10-06",
    timeZone: "America/Hermosillo",
    currency: "MXN",
    days: [
      {
        schemaVersion: 1,
        scope: { restaurantId, branchId },
        date: "2026-10-05",
        timeZone: "America/Hermosillo",
        currency: "MXN",
        salesByChannel: [
          { channel: "table", amountMinor: 10000, paymentCount: 2, tipMinor: 500 },
          { channel: "counter", amountMinor: 5000, paymentCount: 1, tipMinor: 0 },
          { channel: "takeout", ...zero },
          { channel: "delivery", ...zero },
        ],
        salesByMethod: [
          { method: "cash", amountMinor: 12000, paymentCount: 2, tipMinor: 500 },
          { method: "card_manual", ...zero },
          { method: "transfer", amountMinor: 3000, paymentCount: 1, tipMinor: 0 },
        ],
        totals: { salesMinor: 15000, tipsMinor: 500, cashTipsMinor: 500, paymentCount: 3 },
        ordersPaid: { count: 3, amountMinor: 15000, averageMinor: 5000 },
        deliveryFees: { orderCount: 0, amountMinor: 0 },
        deliveriesSettled: { count: 0, cashCollectedMinor: 0 },
        cancellations: { orders: 0, captures: 0, refundPendingMinor: 0 },
        shifts: [{
          shiftId: shift1,
          name: "Matutino",
          status: "closed",
          openedAt: "2026-10-05T10:00:00.000Z",
          closedAt: "2026-10-05T18:00:00.000Z",
          registers: [{
            cashRegisterSessionId: session1,
            registerId: register1,
            cashierId: cashier1,
            status: "closed",
            openedAt: "2026-10-05T10:05:00.000Z",
            closedAt: "2026-10-05T18:00:00.000Z",
            openingFloatMinor: 2000,
            expectedCashBalanceMinor: 14000,
            countedClosingBalanceMinor: 14000,
            differenceMinor: 0,
            movements: [
              { type: "cash_sale", direction: "in", count: 2, amountMinor: 12000 },
            ],
          }],
        }],
      },
      {
        schemaVersion: 1,
        scope: { restaurantId, branchId },
        date: "2026-10-06",
        timeZone: "America/Hermosillo",
        currency: "MXN",
        salesByChannel: [
          { channel: "table", amountMinor: 14350, paymentCount: 1, tipMinor: 850 },
          { channel: "counter", ...zero },
          { channel: "takeout", amountMinor: 8000, paymentCount: 1, tipMinor: 400 },
          { channel: "delivery", ...zero },
        ],
        salesByMethod: [
          { method: "cash", amountMinor: 8000, paymentCount: 1, tipMinor: 400 },
          { method: "card_manual", amountMinor: 14350, paymentCount: 1, tipMinor: 850 },
          { method: "transfer", ...zero },
        ],
        totals: { salesMinor: 22350, tipsMinor: 1250, cashTipsMinor: 400, paymentCount: 2 },
        ordersPaid: { count: 2, amountMinor: 22350, averageMinor: 11175 },
        deliveryFees: { orderCount: 0, amountMinor: 0 },
        deliveriesSettled: { count: 0, cashCollectedMinor: 0 },
        cancellations: { orders: 0, captures: 0, refundPendingMinor: 0 },
        shifts: [{
          shiftId: shift2,
          name: "Vespertino",
          status: "open",
          openedAt: "2026-10-06T14:00:00.000Z",
          closedAt: null,
          registers: [{
            cashRegisterSessionId: session2,
            registerId: register2,
            cashierId: cashier2,
            status: "open",
            openedAt: "2026-10-06T14:05:00.000Z",
            closedAt: null,
            openingFloatMinor: 1500,
            expectedCashBalanceMinor: 9200,
            countedClosingBalanceMinor: null,
            differenceMinor: null,
            movements: [
              { type: "cash_sale", direction: "in", count: 1, amountMinor: 8000 },
              { type: "cash_out", direction: "out", count: 1, amountMinor: 300 },
            ],
          }],
        }],
      },
    ],
    totals: {
      salesMinor: 37350,
      tipsMinor: 1750,
      cashTipsMinor: 900,
      paymentCount: 5,
      ordersPaid: 5,
      ordersPaidAmountMinor: 37350,
      averageMinor: 7470,
    },
  };
  const parsed = parseBranchRangeSummaryV1(raw);
  if (parsed === undefined) throw new Error("TEST_RANGE_INVALID");
  return parsed;
}

async function readWorkbook(buffer: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]);
  return wb;
}

function sheetRows(sheet: ExcelJS.Worksheet): unknown[][] {
  const rows: unknown[][] = [];
  sheet.eachRow((row) => {
    const values = row.values;
    rows.push(Array.isArray(values) ? values.slice(1) : []);
  });
  return rows;
}

test("two-day XLSX writes all 6 sheets in order with integer cents and exact match to CSV range block", async () => {
  const summary = twoDaySummary();
  const buffer = await serializeRangeXlsx(summary);
  const workbook = await readWorkbook(buffer);

  assert.deepEqual(
    workbook.worksheets.map((ws) => ws.name),
    ["Resumen", "Por día", "Canales", "Métodos", "Turnos", "Movimientos"],
  );

  // Verify every monetary column across all sheets has integer number values and no #,##0 numFmt
  for (const sheet of workbook.worksheets) {
    const headerRow = sheet.getRow(1);
    const headers: string[] = [];
    headerRow.eachCell((cell, colNumber) => {
      headers[colNumber - 1] = String(cell.value ?? "");
    });
    const moneyCols = headers
      .map((name, index) => (name.includes("importe (centavos)") ? index + 1 : -1))
      .filter((col) => col > 0);
    if (moneyCols.length > 0) {
      assert.ok(headers.includes("moneda"), `Sheet ${sheet.name} must have a separate moneda column`);
    }
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      for (const col of moneyCols) {
        const cell = row.getCell(col);
        assert.equal(typeof cell.value, "number", `${sheet.name}!R${rowNumber}C${col} must be number`);
        assert.ok(Number.isInteger(cell.value), `${sheet.name}!R${rowNumber}C${col} must be integer`);
        assert.equal((cell.numFmt ?? "").includes("#,##0"), false);
      }
    });
  }

  // Exact match between Resumen sheet and the `rango` row of rangeSummaryRows
  const csvRows = rangeSummaryRows(summary);
  const csvRange = csvRows[csvRows.length - 1];
  assert.ok(csvRange !== undefined && csvRange[0] === "rango");
  const detail = Object.fromEntries((csvRange[7] ?? "").split(";").map((pair) => pair.split("=")));

  const resumen = workbook.getWorksheet("Resumen");
  assert.ok(resumen !== undefined);
  const resumenData = sheetRows(resumen)[1];
  assert.ok(resumenData !== undefined);
  assert.equal(resumenData[2], csvRange[3]); // zona
  assert.equal(resumenData[3], csvRange[4]); // moneda
  assert.equal(resumenData[4], Number(csvRange[5])); // ventas (centavos)
  assert.equal(resumenData[5], Number(detail.propinas)); // propinas (centavos)
  assert.equal(resumenData[6], Number(detail.efectivo)); // propinas efectivo (centavos)
  assert.equal(resumenData[7], Number(csvRange[6])); // pagos
  assert.equal(resumenData[8], Number(detail.ordenes_pagadas)); // ordenes pagadas
  assert.equal(resumenData[9], summary.totals.ordersPaidAmountMinor);
  assert.equal(resumenData[10], Number(detail.ticket)); // ticket promedio (centavos)

  // Por día has 1 row per day
  const porDia = workbook.getWorksheet("Por día");
  assert.ok(porDia !== undefined);
  assert.equal(sheetRows(porDia).length, 1 + summary.days.length);
  assert.equal(sheetRows(porDia)[1]?.[3], 15000);
  assert.equal(sheetRows(porDia)[2]?.[3], 22350);

  // Canales & Métodos filter paymentCount > 0
  const canales = workbook.getWorksheet("Canales");
  const metodos = workbook.getWorksheet("Métodos");
  assert.ok(canales !== undefined && metodos !== undefined);
  assert.equal(sheetRows(canales).length, 1 + 4);
  assert.equal(sheetRows(metodos).length, 1 + 4);

  // Turnos & Movimientos match CSV counts
  const csvTurnos = csvRows.filter((row) => row[1] === "turno");
  const csvMovs = csvRows.filter((row) => row[1] === "movimiento");
  const turnos = workbook.getWorksheet("Turnos");
  const movimientos = workbook.getWorksheet("Movimientos");
  assert.ok(turnos !== undefined && movimientos !== undefined);
  assert.equal(sheetRows(turnos).length, 1 + csvTurnos.length);
  assert.equal(sheetRows(movimientos).length, 1 + csvMovs.length);
});

test("null averageMinor writes empty cell instead of literal null", async () => {
  const empty = parseBranchRangeSummaryV1({
    schemaVersion: 1,
    scope: { restaurantId, branchId },
    from: "2026-10-05",
    to: "2026-10-05",
    timeZone: "America/Hermosillo",
    currency: "MXN",
    days: [{
      schemaVersion: 1,
      scope: { restaurantId, branchId },
      date: "2026-10-05",
      timeZone: "America/Hermosillo",
      currency: "MXN",
      salesByChannel: ["table", "counter", "takeout", "delivery"].map((channel) => ({ channel, ...zero })),
      salesByMethod: ["cash", "card_manual", "transfer"].map((method) => ({ method, ...zero })),
      totals: { salesMinor: 0, tipsMinor: 0, cashTipsMinor: 0, paymentCount: 0 },
      ordersPaid: { count: 0, amountMinor: 0, averageMinor: null },
      deliveryFees: { orderCount: 0, amountMinor: 0 },
      deliveriesSettled: { count: 0, cashCollectedMinor: 0 },
      cancellations: { orders: 0, captures: 0, refundPendingMinor: 0 },
      shifts: [],
    }],
    totals: {
      salesMinor: 0, tipsMinor: 0, cashTipsMinor: 0, paymentCount: 0,
      ordersPaid: 0, ordersPaidAmountMinor: 0, averageMinor: null,
    },
  });
  assert.ok(empty !== undefined);
  const workbook = await readWorkbook(await serializeRangeXlsx(empty));
  const ticketCell = workbook.getWorksheet("Resumen")?.getRow(2).getCell(11).value;
  assert.ok(ticketCell === null || ticketCell === undefined || ticketCell === "");
  assert.notEqual(ticketCell, "null");
});

test("more than 2000 rows uses streaming WorkbookWriter and reads back cleanly", async () => {
  const base = twoDaySummary();
  const baseDay = base.days[0];
  const baseShift = baseDay?.shifts[0];
  const baseReg = baseShift?.registers[0];
  assert.ok(baseDay !== undefined && baseShift !== undefined && baseReg !== undefined);

  const manyMovements = Array.from({ length: XLSX_STREAMING_ROW_THRESHOLD + 50 }, (_, index) => ({
    type: "cash_sale" as const,
    direction: "in" as const,
    count: 1,
    amountMinor: 100 + index,
  }));
  const largeSummary: BranchRangeSummaryV1 = {
    ...base,
    days: [{
      ...baseDay,
      shifts: [{
        ...baseShift,
        registers: [{ ...baseReg, movements: manyMovements }],
      }],
    }],
  };

  assert.ok(countRangeXlsxRows(largeSummary) > XLSX_STREAMING_ROW_THRESHOLD);
  const buffer = await serializeRangeXlsx(largeSummary);
  const workbook = await readWorkbook(buffer);
  assert.deepEqual(
    workbook.worksheets.map((ws) => ws.name),
    ["Resumen", "Por día", "Canales", "Métodos", "Turnos", "Movimientos"],
  );
  const movimientos = workbook.getWorksheet("Movimientos");
  assert.ok(movimientos !== undefined);
  assert.equal(movimientos.rowCount, 1 + manyMovements.length);
  assert.equal(movimientos.getRow(2).getCell(5).value, 100);
  assert.equal(movimientos.getRow(1 + manyMovements.length).getCell(5).value, 100 + manyMovements.length - 1);
});
