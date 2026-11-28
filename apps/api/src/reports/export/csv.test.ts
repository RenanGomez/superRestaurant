import assert from "node:assert/strict";
import test from "node:test";

import { parseBranchDaySummaryV1, parseBranchRangeSummaryV1 } from "@super-restaurant/shared-types";

import { daySummaryRows, rangeSummaryRows, serializeRfc4180 } from "./csv.js";

const HEADER = ["seccion", "concepto", "zona", "moneda", "importe", "conteo", "detalle"] as const;
const restaurantId = "1e37ae13-8507-484c-969f-2176f77b7000";
const branchId = "23723e10-c0bf-49fd-9363-4f0e2c60e955";
const shiftId = "3f0c1b8e-1111-4aaa-9bbb-000000000001";
const register1 = "3f0c1b8e-1111-4aaa-9bbb-000000000002";
const register2 = "3f0c1b8e-1111-4aaa-9bbb-000000000003";
const session1 = "3f0c1b8e-1111-4aaa-9bbb-000000000004";
const session2 = "3f0c1b8e-1111-4aaa-9bbb-000000000005";
const cashier1 = "3f0c1b8e-1111-4aaa-9bbb-000000000006";
const cashier2 = "3f0c1b8e-1111-4aaa-9bbb-000000000007";
const shiftId2 = "3f0c1b8e-1111-4aaa-9bbb-000000000008";
const register3 = "3f0c1b8e-1111-4aaa-9bbb-000000000009";
const session3 = "3f0c1b8e-1111-4aaa-9bbb-000000000010";
const cashier3 = "3f0c1b8e-1111-4aaa-9bbb-000000000011";
const zero = { amountMinor: 0, paymentCount: 0, tipMinor: 0 };

function parsed(value: unknown) {
  const summary = parseBranchDaySummaryV1(value);
  if (summary === undefined) throw new Error("TEST_SUMMARY_INVALID");
  return summary;
}

function richSummary(): unknown {
  return {
    cancellations: { captures: 1, orders: 2, refundPendingMinor: 3000 },
    currency: "MXN",
    date: "2026-10-05",
    deliveriesSettled: { cashCollectedMinor: 2500, count: 1 },
    deliveryFees: { amountMinor: 2500, orderCount: 1 },
    ordersPaid: { amountMinor: 15000, count: 3 },
    salesByChannel: [
      { amountMinor: 10000, channel: "table", paymentCount: 2, tipMinor: 500 },
      { amountMinor: 5000, channel: "counter", paymentCount: 1, tipMinor: 0 },
      { channel: "takeout", ...zero },
      { channel: "delivery", ...zero },
    ],
    salesByMethod: [
      { amountMinor: 12000, method: "cash", paymentCount: 2, tipMinor: 500 },
      { method: "card_manual", ...zero },
      { amountMinor: 3000, method: "transfer", paymentCount: 1, tipMinor: 0 },
    ],
    schemaVersion: 1,
    scope: { branchId, restaurantId },
    shifts: [{
      closedAt: "2026-10-05T18:00:00.000Z",
      name: "Turno matutino",
      openedAt: "2026-10-05T10:00:00.000Z",
      registers: [{
        cashRegisterSessionId: session1,
        cashierId: cashier1,
        closedAt: "2026-10-05T14:00:00.000Z",
        countedClosingBalanceMinor: 4850,
        differenceMinor: -150,
        expectedCashBalanceMinor: 5000,
        movements: [{ amountMinor: 3000, count: 2, direction: "in", type: "cash_sale" }],
        openedAt: "2026-10-05T10:05:00.000Z",
        openingFloatMinor: 2000,
        registerId: register1,
        status: "closed",
      }, {
        cashRegisterSessionId: session2,
        cashierId: cashier2,
        closedAt: "2026-10-05T18:00:00.000Z",
        countedClosingBalanceMinor: 1000,
        differenceMinor: 0,
        expectedCashBalanceMinor: 1000,
        movements: [
          { amountMinor: 500, count: 1, direction: "in", type: "cash_in" },
          { amountMinor: 500, count: 1, direction: "out", type: "cash_out" },
        ],
        openedAt: "2026-10-05T14:05:00.000Z",
        openingFloatMinor: 1000,
        registerId: register2,
        status: "closed",
      }],
      shiftId,
      status: "closed",
    }, {
      closedAt: "2026-10-06T02:00:00.000Z",
      name: "Turno nocturno",
      openedAt: "2026-10-05T18:00:00.000Z",
      registers: [{
        cashRegisterSessionId: session3,
        cashierId: cashier3,
        closedAt: "2026-10-06T02:00:00.000Z",
        countedClosingBalanceMinor: 700,
        differenceMinor: 200,
        expectedCashBalanceMinor: 500,
        movements: [{ amountMinor: 200, count: 1, direction: "in", type: "cash_sale" }],
        openedAt: "2026-10-05T18:05:00.000Z",
        openingFloatMinor: 300,
        registerId: register3,
        status: "closed",
      }],
      shiftId: shiftId2,
      status: "closed",
    }],
    timeZone: "America/Hermosillo",
    totals: { cashTipsMinor: 500, paymentCount: 3, salesMinor: 15000, tipsMinor: 500 },
  };
}

function emptySummary(): unknown {
  return {
    cancellations: { captures: 0, orders: 0, refundPendingMinor: 0 },
    currency: "MXN",
    date: "2026-10-06",
    deliveriesSettled: { cashCollectedMinor: 0, count: 0 },
    deliveryFees: { amountMinor: 0, orderCount: 0 },
    ordersPaid: { amountMinor: 0, count: 0 },
    salesByChannel: ["table", "counter", "takeout", "delivery"].map((channel) => ({ channel, ...zero })),
    salesByMethod: ["cash", "card_manual", "transfer"].map((method) => ({ method, ...zero })),
    schemaVersion: 1,
    scope: { branchId, restaurantId },
    shifts: [],
    timeZone: "America/Hermosillo",
    totals: { cashTipsMinor: 0, paymentCount: 0, salesMinor: 0, tipsMinor: 0 },
  };
}

test("rich day maps every section in table order: all turns, then all registers, then all movements", () => {
  const rows = daySummaryRows(parsed(richSummary()));
  assert.deepEqual(rows, [
    HEADER,
    ["totales", "pagos cobrados", "America/Hermosillo", "MXN", "15000", "3", "propinas=500;efectivo=500"],
    ["ordenes", "pagadas", "", "MXN", "15000", "3", "ticket="],
    ["entregas", "cargo congelado", "", "MXN", "2500", "1", ""],
    ["entregas", "liquidadas", "", "MXN", "2500", "1", ""],
    ["cancelaciones", "ordenes", "America/Hermosillo", "", "", "2", "capturas=1;devolucion_pendiente=3000"],
    ["canal", "table", "", "MXN", "10000", "2", "propina=500"],
    ["canal", "counter", "", "MXN", "5000", "1", "propina=0"],
    ["metodo", "cash", "", "MXN", "12000", "2", "propina=500"],
    ["metodo", "transfer", "", "MXN", "3000", "1", "propina=0"],
    ["turno", shiftId, "America/Hermosillo", "", "", "2",
      "nombre=Turno matutino;estado=closed;abierto=2026-10-05T10:00:00.000Z;cerrado=2026-10-05T18:00:00.000Z"],
    ["turno", shiftId2, "America/Hermosillo", "", "", "1",
      "nombre=Turno nocturno;estado=closed;abierto=2026-10-05T18:00:00.000Z;cerrado=2026-10-06T02:00:00.000Z"],
    ["caja", register1, "America/Hermosillo", "MXN", "5000", "1",
      `turno=${shiftId};estado=closed;contado=4850;diferencia=-150`],
    ["caja", register2, "America/Hermosillo", "MXN", "1000", "2",
      `turno=${shiftId};estado=closed;contado=1000;diferencia=0`],
    ["caja", register3, "America/Hermosillo", "MXN", "500", "1",
      `turno=${shiftId2};estado=closed;contado=700;diferencia=200`],
    ["movimiento", "cash_sale", "America/Hermosillo", "MXN", "3000", "2", `caja=${register1};direccion=in`],
    ["movimiento", "cash_in", "America/Hermosillo", "MXN", "500", "1", `caja=${register2};direccion=in`],
    ["movimiento", "cash_out", "America/Hermosillo", "MXN", "500", "1", `caja=${register2};direccion=out`],
    ["movimiento", "cash_sale", "America/Hermosillo", "MXN", "200", "1", `caja=${register3};direccion=in`],
  ]);
});

test("commas, quotes and line breaks are escaped and re-read by a minimal RFC 4180 reader", () => {
  const rows = [
    ["campo,coma", 'comilla "doble"', "salto\nlinea", "crlf\r\nfin", "normal"],
    ["", "", "", "", ""],
  ];
  const serialized = serializeRfc4180(rows);
  assert.equal(serialized,
    '"campo,coma","comilla ""doble""","salto\nlinea","crlf\r\nfin",normal\r\n,,,,\r\n');
  assert.deepEqual(readCsv(serialized), rows);
});

test("negative differenceMinor keeps its sign", () => {
  const caja = daySummaryRows(parsed(richSummary())).find((row) => row[0] === "caja" && row[1] === register1);
  assert.ok(caja !== undefined);
  assert.match(caja[6] ?? "", /diferencia=-150$/u);
});

test("a day without payments keeps the header and has no channel or method rows", () => {
  const rows = daySummaryRows(parsed(emptySummary()));
  assert.deepEqual(rows, [
    HEADER,
    ["totales", "pagos cobrados", "America/Hermosillo", "MXN", "0", "0", "propinas=0;efectivo=0"],
    ["ordenes", "pagadas", "", "MXN", "0", "0", "ticket="],
    ["entregas", "cargo congelado", "", "MXN", "0", "0", ""],
    ["entregas", "liquidadas", "", "MXN", "0", "0", ""],
    ["cancelaciones", "ordenes", "America/Hermosillo", "", "", "0", "capturas=0;devolucion_pendiente=0"],
  ]);
  assert.equal(rows.some((row) => row[0] === "canal" || row[0] === "metodo"), false);
});

test("a null averageMinor leaves the ticket cell empty, never the literal null", () => {
  const rows = daySummaryRows(parsed({
    ...(emptySummary() as Record<string, unknown>),
    ordersPaid: { amountMinor: 0, averageMinor: null, count: 0 },
  }));
  assert.deepEqual(rows[2], ["ordenes", "pagadas", "", "MXN", "0", "0", "ticket="]);
});

test("a paid day writes the average ticket in minor units", () => {
  const rows = daySummaryRows(parsed({
    ...(richSummary() as Record<string, unknown>),
    ordersPaid: { amountMinor: 15000, averageMinor: 15000, count: 3 },
  }));
  assert.deepEqual(rows[2], ["ordenes", "pagadas", "", "MXN", "15000", "3", "ticket=15000"]);
  assert.ok(rows.every((row) => row.length === 7));
});

const RANGE_HEADER = ["fecha", "seccion", "concepto", "zona", "moneda", "importe", "conteo", "detalle"] as const;
const ONE_RICH_DAY_TOTALS = {
  averageMinor: 5000, cashTipsMinor: 500, ordersPaid: 3, ordersPaidAmountMinor: 15000, paymentCount: 3,
  salesMinor: 15000, tipsMinor: 500,
};
const TWO_RICH_DAYS_TOTALS = {
  averageMinor: 5000, cashTipsMinor: 1000, ordersPaid: 6, ordersPaidAmountMinor: 30000, paymentCount: 6,
  salesMinor: 30000, tipsMinor: 1000,
};
const NO_PAYMENTS_TOTALS = {
  averageMinor: null, cashTipsMinor: 0, ordersPaid: 0, ordersPaidAmountMinor: 0, paymentCount: 0,
  salesMinor: 0, tipsMinor: 0,
};

function dayOf(date: string, kind: "rich" | "empty" = "rich"): unknown {
  const base = kind === "rich" ? richSummary() : emptySummary();
  return { ...(base as Record<string, unknown>), date };
}

function rangeOf(days: readonly unknown[], totals: Record<string, unknown>): unknown {
  const dates = days.map((day) => (day as Record<string, unknown>).date);
  const from = dates[0];
  const to = dates[dates.length - 1];
  if (typeof from !== "string" || typeof to !== "string") throw new Error("TEST_RANGE_DATES");
  return {
    currency: "MXN", days, from, schemaVersion: 1, scope: { branchId, restaurantId },
    timeZone: "America/Hermosillo", to, totals,
  };
}

function parsedRange(value: unknown) {
  const summary = parseBranchRangeSummaryV1(value);
  if (summary === undefined) throw new Error("TEST_RANGE_INVALID");
  return summary;
}

test("range puts the date first, keeps every day's rows in order and ends with the range block", () => {
  const summary = parsedRange(rangeOf([dayOf("2026-10-07"), dayOf("2026-10-08", "empty")], ONE_RICH_DAY_TOTALS));
  const rows = rangeSummaryRows(summary);
  const firstDay = summary.days[0];
  const secondDay = summary.days[1];
  if (firstDay === undefined || secondDay === undefined) throw new Error("TEST_RANGE_DAYS");
  const dayOne = rows.slice(1, daySummaryRows(firstDay).length);
  const dayTwo = rows.slice(1 + dayOne.length, rows.length - 1);
  assert.deepEqual(rows[0], RANGE_HEADER);
  assert.deepEqual(dayOne, daySummaryRows(firstDay).slice(1).map((row) => ["2026-10-07", ...row]));
  assert.deepEqual(dayTwo, daySummaryRows(secondDay).slice(1).map((row) => ["2026-10-08", ...row]));
  assert.ok(dayOne.every((row) => row[0] === "2026-10-07"));
  assert.ok(dayTwo.every((row) => row[0] === "2026-10-08"));
  assert.equal(rows[rows.length - 1]?.[0], "rango");
  assert.ok(rows.every((row) => row.length === 8));
});

test("range block matches the contract totals exactly", () => {
  const rows = rangeSummaryRows(parsedRange(rangeOf([dayOf("2026-10-07")], ONE_RICH_DAY_TOTALS)));
  assert.deepEqual(rows[rows.length - 1], [
    "rango", "totales", "", "America/Hermosillo", "MXN", "15000", "3",
    "propinas=500;efectivo=500;ordenes_pagadas=3;ticket=5000",
  ]);
});

test("a range with an empty day in the middle sums only the contract day totals", () => {
  const rows = rangeSummaryRows(parsedRange(rangeOf(
    [dayOf("2026-11-01"), dayOf("2026-11-02", "empty"), dayOf("2026-11-03")],
    TWO_RICH_DAYS_TOTALS,
  )));
  const daySales = rows.filter((row) => row[0] !== "rango" && row[1] === "totales").map((row) => Number(row[5]));
  assert.deepEqual(daySales, [15000, 0, 15000]);
  assert.equal(rows[rows.length - 1]?.[5], String(daySales.reduce((total, value) => total + value, 0)));
  assert.equal(rows[rows.length - 1]?.[5], "30000");
});

test("a null averageMinor leaves ticket= empty in the range block, never ticket=null", () => {
  const rows = rangeSummaryRows(parsedRange(rangeOf(
    [dayOf("2026-12-01", "empty"), dayOf("2026-12-02", "empty")],
    NO_PAYMENTS_TOTALS,
  )));
  const range = rows[rows.length - 1];
  assert.ok(range !== undefined);
  assert.match(range[7] ?? "", /;ticket=$/u);
  assert.equal((range[7] ?? "").includes("ticket=null"), false);
  assert.deepEqual(range.slice(0, 7), ["rango", "totales", "", "America/Hermosillo", "MXN", "0", "0"]);
});

test("serializing range rows still escapes commas and quotes and every row ends in CRLF", () => {
  const base = richSummary() as Record<string, unknown>;
  const shifts = base.shifts as Record<string, unknown>[];
  const first = shifts[0];
  if (first === undefined) throw new Error("TEST_DAY_NO_SHIFT");
  const tricky = { ...base, date: "2026-10-07", shifts: [{ ...first, name: 'Turno "A", noche' }, ...shifts.slice(1)] };
  const rows = rangeSummaryRows(parsedRange(rangeOf([tricky], ONE_RICH_DAY_TOTALS)));
  const serialized = serializeRfc4180(rows);
  assert.match(serialized, /nombre=Turno ""A"", noche/u);
  assert.ok(serialized.endsWith("\r\n"));
  assert.deepEqual(readCsv(serialized), rows);
  assert.ok(rows.every((row) => row.length === 8));
  assert.ok(readCsv(serialized).every((row) => row.length === 8));
});

test("the daily file keeps its seven columns and its Wave 7 header", () => {
  const rows = daySummaryRows(parsed(richSummary()));
  assert.deepEqual(rows[0], HEADER);
  assert.ok(rows.every((row) => row.length === 7));
});

test("bom is off by default, on with bom:true, every row ends in CRLF and empty fields keep their comma", () => {
  assert.equal(serializeRfc4180([]), "");
  assert.equal(serializeRfc4180([], { bom: true }), "\uFEFF");
  assert.equal(serializeRfc4180([["a", "b"]]), "a,b\r\n");
  assert.equal(serializeRfc4180([["a", "b"]], { bom: true }), "\uFEFFa,b\r\n");
  assert.equal(serializeRfc4180([["a", "", "c"], ["", ""]]), "a,,c\r\n,\r\n");
  assert.equal(serializeRfc4180([["a"]]).startsWith("\uFEFF"), false);
  assert.equal(serializeRfc4180([["a"]], { bom: true }).startsWith("\uFEFF"), true);
});

function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let index = 0;
  while (index < text.length) {
    const char = text.charAt(index);
    if (quoted) {
      if (char === '"') {
        if (text.charAt(index + 1) === '"') { field += '"'; index += 2; continue; }
        quoted = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }
    if (char === '"') { quoted = true; index += 1; continue; }
    if (char === ",") { row.push(field); field = ""; index += 1; continue; }
    if (char === "\r" && text.charAt(index + 1) === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      index += 2;
      continue;
    }
    field += char;
    index += 1;
  }
  return rows;
}
