import assert from "node:assert/strict";
import test from "node:test";

import { parseBranchRangeSummaryV1, type BranchRangeSummaryV1 } from "@super-restaurant/shared-types";

import { serializeRangePdf } from "./pdf.js";

const restaurantId = "1e37ae13-8507-484c-969f-2176f77b7000";
const branchId = "23723e10-c0bf-49fd-9363-4f0e2c60e955";
const timeZone = "America/Hermosillo";
const currency = "MXN";
const zero = { amountMinor: 0, paymentCount: 0, tipMinor: 0 } as const;

interface DayAmounts {
  readonly salesMinor: number;
  readonly tipsMinor: number;
  readonly paymentCount: number;
  readonly ordersPaid: number;
}

function averageMinor(amountMinor: number, ordersPaid: number): number | null {
  return ordersPaid === 0 ? null : Math.floor((2 * amountMinor + ordersPaid) / (2 * ordersPaid));
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function buildRange(from: string, dayCount: number, amounts: DayAmounts): BranchRangeSummaryV1 {
  const days = Array.from({ length: dayCount }, (_, index) => {
    const date = addDays(from, index);
    return {
      schemaVersion: 1,
      scope: { restaurantId, branchId },
      date,
      timeZone,
      currency,
      salesByChannel: [
        { channel: "table", amountMinor: amounts.salesMinor, paymentCount: amounts.paymentCount, tipMinor: amounts.tipsMinor },
        { channel: "counter", ...zero },
        { channel: "takeout", ...zero },
        { channel: "delivery", ...zero },
      ],
      salesByMethod: [
        { method: "cash", amountMinor: amounts.salesMinor, paymentCount: amounts.paymentCount, tipMinor: amounts.tipsMinor },
        { method: "card_manual", ...zero },
        { method: "transfer", ...zero },
      ],
      totals: {
        salesMinor: amounts.salesMinor,
        tipsMinor: amounts.tipsMinor,
        cashTipsMinor: amounts.tipsMinor,
        paymentCount: amounts.paymentCount,
      },
      ordersPaid: {
        count: amounts.ordersPaid,
        amountMinor: amounts.salesMinor,
        averageMinor: averageMinor(amounts.salesMinor, amounts.ordersPaid),
      },
      deliveryFees: { orderCount: 0, amountMinor: 0 },
      deliveriesSettled: { count: 0, cashCollectedMinor: 0 },
      cancellations: { orders: 0, captures: 0, refundPendingMinor: 0 },
      shifts: [],
    };
  });
  const raw = {
    schemaVersion: 1,
    scope: { restaurantId, branchId },
    from,
    to: addDays(from, dayCount - 1),
    timeZone,
    currency,
    days,
    totals: {
      salesMinor: amounts.salesMinor * dayCount,
      tipsMinor: amounts.tipsMinor * dayCount,
      cashTipsMinor: amounts.tipsMinor * dayCount,
      paymentCount: amounts.paymentCount * dayCount,
      ordersPaid: amounts.ordersPaid * dayCount,
      ordersPaidAmountMinor: amounts.salesMinor * dayCount,
      averageMinor: averageMinor(amounts.salesMinor * dayCount, amounts.ordersPaid * dayCount),
    },
  };
  const parsed = parseBranchRangeSummaryV1(raw);
  if (parsed === undefined) throw new Error("TEST_RANGE_INVALID");
  return parsed;
}

function pdfText(buffer: Buffer): string {
  const source = buffer.toString("latin1");
  let text = "";
  for (const match of source.matchAll(/<([0-9a-fA-F\s]+)>|\(((?:\\.|[^)\\])*)\)/gu)) {
    const hex = match[1];
    const literal = match[2];
    if (hex !== undefined) text += Buffer.from(hex.replace(/\s+/gu, ""), "hex").toString("latin1");
    else if (literal !== undefined) text += literal.replace(/\\([()\\])/gu, "$1");
  }
  return text;
}

test("compress false starts with %PDF-1. and keeps integer cent totals literal", async () => {
  const summary = buildRange("2026-10-05", 1, {
    salesMinor: 100001,
    tipsMinor: 0,
    paymentCount: 1,
    ordersPaid: 1,
  });
  const buffer = await serializeRangePdf(summary, { compress: false });
  const text = pdfText(buffer);
  assert.ok(buffer.toString("latin1").startsWith("%PDF-1."), "buffer must be a PDF");
  assert.ok(text.includes("100001"), "integer cent total must be literal when uncompressed");
  assert.ok(text.includes("importe (centavos)"), "money header must name the unit");
});

test("cover text names the range and the restaurant time zone", async () => {
  const summary = buildRange("2026-10-05", 2, {
    salesMinor: 15000,
    tipsMinor: 500,
    paymentCount: 3,
    ordersPaid: 3,
  });
  const text = pdfText(await serializeRangePdf(summary, { compress: false }));
  assert.ok(text.includes("2026-10-05"));
  assert.ok(text.includes("2026-10-06"));
  assert.ok(text.includes(timeZone));
});

test("31 days counts at most 40 page objects", async () => {
  const summary = buildRange("2026-10-01", 31, {
    salesMinor: 0,
    tipsMinor: 0,
    paymentCount: 0,
    ordersPaid: 0,
  });
  const text = (await serializeRangePdf(summary, { compress: false })).toString("latin1");
  const pages = [...text.matchAll(/\/Type\s*\/Page\b/gu)].length;
  assert.ok(pages > 0, "must render at least one page");
  assert.ok(pages <= 40, `expected <= 40 pages, got ${pages}`);
});
