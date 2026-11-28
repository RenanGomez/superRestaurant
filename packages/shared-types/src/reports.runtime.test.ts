import {
  BRANCH_RANGE_SUMMARY_MAX_DAYS,
  parseBranchDaySummaryRequestV1,
  parseBranchDaySummaryV1,
  parseBranchRangeSummaryRequestV1,
  parseBranchRangeSummaryV1,
} from "./index.js";

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

const scope = {
  branchId: "23723e10-c0bf-49fd-9363-4f0e2c60e955",
  restaurantId: "1e37ae13-8507-484c-969f-2176f77b7000",
};
const id = (suffix: string): string => `2ee5f057-7971-468d-b197-f946911743${suffix}`;

const request = { date: "2026-10-05", schemaVersion: 1, scope } as const;
expect(parseBranchDaySummaryRequestV1(request) !== undefined, "exact request parses");
for (const invalid of [
  { ...request, date: "2026-02-30" },
  { ...request, date: "2026-5-1" },
  { ...request, date: "1999-12-31" },
  { ...request, date: "2026-10-05T00:00:00Z" },
  { ...request, date: 20261005 },
  { ...request, schemaVersion: 2 },
  { ...request, extra: true },
  { schemaVersion: 1, scope },
  { ...request, scope: { ...scope, branchId: "x" } },
  { ...request, scope: { restaurantId: scope.restaurantId } },
  null,
  [],
]) expect(parseBranchDaySummaryRequestV1(invalid) === undefined, "request rejects invalid shapes");

const channels = [
  { amountMinor: 0, channel: "table", paymentCount: 0, tipMinor: 0 },
  { amountMinor: 10100, channel: "counter", paymentCount: 2, tipMinor: 500 },
  { amountMinor: 2000, channel: "takeout", paymentCount: 1, tipMinor: 100 },
  { amountMinor: 12500, channel: "delivery", paymentCount: 2, tipMinor: 0 },
];
const methods = [
  { amountMinor: 13600, method: "cash", paymentCount: 3, tipMinor: 500 },
  { amountMinor: 9000, method: "card_manual", paymentCount: 1, tipMinor: 0 },
  { amountMinor: 2000, method: "transfer", paymentCount: 1, tipMinor: 100 },
];
const closedRegister = {
  cashRegisterSessionId: id("01"), cashierId: id("02"), closedAt: "2026-10-05T14:00:00.000Z",
  countedClosingBalanceMinor: 23300, differenceMinor: -200, expectedCashBalanceMinor: 23500,
  movements: [
    { amountMinor: 5000, count: 1, direction: "in", type: "cash_in" },
    { amountMinor: 10000, count: 1, direction: "in", type: "cash_sale" },
  ],
  openedAt: "2026-10-05T08:00:00.000Z", openingFloatMinor: 10000, registerId: id("03"), status: "closed",
};
const openRegister = {
  cashRegisterSessionId: id("04"), cashierId: id("02"), closedAt: null, countedClosingBalanceMinor: null,
  differenceMinor: null, expectedCashBalanceMinor: 6500, movements: [],
  openedAt: "2026-10-05T15:00:00.000Z", openingFloatMinor: 5000, registerId: id("05"), status: "open",
};
const summary = {
  cancellations: { captures: 1, orders: 1, refundPendingMinor: 5500 },
  currency: "MXN",
  date: "2026-10-05",
  deliveriesSettled: { cashCollectedMinor: 3500, count: 1 },
  deliveryFees: { amountMinor: 3000, orderCount: 1 },
  ordersPaid: { amountMinor: 22600, count: 4 },
  salesByChannel: channels,
  salesByMethod: methods,
  schemaVersion: 1,
  scope,
  shifts: [
    { closedAt: "2026-10-05T14:00:00.000Z", name: "Turno matutino", openedAt: "2026-10-05T08:00:00.000Z",
      registers: [closedRegister], shiftId: id("06"), status: "closed" },
    { closedAt: null, name: "Turno vespertino", openedAt: "2026-10-05T15:00:00.000Z",
      registers: [openRegister], shiftId: id("07"), status: "open" },
  ],
  timeZone: "America/Hermosillo",
  totals: { cashTipsMinor: 500, paymentCount: 5, salesMinor: 24600, tipsMinor: 600 },
};

const parsed = parseBranchDaySummaryV1(summary);
expect(parsed !== undefined, "coherent summary parses");
expect(parsed?.totals.salesMinor === 24600 && parsed.shifts.length === 2 && parsed.cancellations.orders === 1,
  "parsed summary keeps the figures");
expect(Object.isFrozen(parsed) && Object.isFrozen(parsed?.salesByChannel), "parsed summary is frozen");
expect(parsed?.cancellations.refundPendingMinor === 5500, "pending refund obligations are kept");
// Additive field: an older producer omits it and it reads as zero.
const legacy = parseBranchDaySummaryV1({ ...summary, cancellations: { captures: 1, orders: 1 } });
expect(legacy?.cancellations.refundPendingMinor === 0 && legacy.cancellations.orders === 1, "missing refundPendingMinor reads as 0");
for (const bad of [
  { captures: 1, orders: 1, refundPendingMinor: -1 }, { captures: 1, orders: 1, refundPendingMinor: 1.5 },
  { captures: 1, orders: 1, refundPendingMinor: 2 ** 53 }, { captures: 1, orders: 1, refundPendingMinor: "5500" },
  { captures: 1, orders: 0, refundPendingMinor: 100 }, { captures: 1, orders: 1, refundPendingMinor: 1, extra: 1 },
  { captures: 1, orders: 1, extra: 1 },
]) expect(parseBranchDaySummaryV1({ ...summary, cancellations: bad }) === undefined, `cancellations reject ${JSON.stringify(bad)}`);

// Additive `ordersPaid.averageMinor`: optional on parse so older producers stay valid across a release.
expect(parsed !== undefined && !Object.hasOwn(parsed.ordersPaid, "averageMinor"), "missing averageMinor stays absent");
const withAverage = parseBranchDaySummaryV1({ ...summary, ordersPaid: { amountMinor: 100002, averageMinor: 33334, count: 3 } });
expect(withAverage !== undefined && withAverage.ordersPaid.averageMinor === 33334 && withAverage.ordersPaid.count === 3,
  "averageMinor is kept");
const nullAverage = parseBranchDaySummaryV1({ ...summary, ordersPaid: { amountMinor: 22600, averageMinor: null, count: 4 } });
expect(nullAverage !== undefined && nullAverage.ordersPaid.averageMinor === null, "null averageMinor is kept");
for (const averageMinor of [-1, 1.5, "33334", Number.MAX_SAFE_INTEGER + 2]) {
  expect(parseBranchDaySummaryV1({ ...summary, ordersPaid: { amountMinor: 22600, averageMinor, count: 4 } }) === undefined,
    `ordersPaid rejects averageMinor ${String(averageMinor)}`);
}
expect(parseBranchDaySummaryV1({ ...summary, ordersPaid: { amountMinor: 22600, averageMinor: 5650, count: 4 },
  totals: { ...summary.totals, salesMinor: 24601 } }) === undefined, "coherence still fails closed with averageMinor");

// An empty day is all zeros, never null.
const empty = {
  ...summary,
  cancellations: { captures: 0, orders: 0, refundPendingMinor: 0 },
  deliveriesSettled: { cashCollectedMinor: 0, count: 0 },
  deliveryFees: { amountMinor: 0, orderCount: 0 },
  ordersPaid: { amountMinor: 0, count: 0 },
  salesByChannel: channels.map((row) => ({ ...row, amountMinor: 0, paymentCount: 0, tipMinor: 0 })),
  salesByMethod: methods.map((row) => ({ ...row, amountMinor: 0, paymentCount: 0, tipMinor: 0 })),
  shifts: [],
  totals: { cashTipsMinor: 0, paymentCount: 0, salesMinor: 0, tipsMinor: 0 },
};
expect(parseBranchDaySummaryV1(empty) !== undefined, "empty day parses");

const mutated: readonly [string, unknown][] = [
  ["channel sum drifts", { ...summary, salesByChannel: channels.map((row, i) => i === 1 ? { ...row, amountMinor: 10101 } : row) }],
  ["method sum drifts", { ...summary, salesByMethod: methods.map((row, i) => i === 1 ? { ...row, amountMinor: 9001 } : row) }],
  ["total drifts", { ...summary, totals: { ...summary.totals, salesMinor: 24601 } }],
  ["payment count drifts", { ...summary, totals: { ...summary.totals, paymentCount: 6 } }],
  ["tips drift", { ...summary, totals: { ...summary.totals, tipsMinor: 601 } }],
  ["cash tips differ from the cash method", { ...summary, totals: { ...summary.totals, cashTipsMinor: 400 } }],
  ["cash tips above all tips", { ...summary, totals: { ...summary.totals, cashTipsMinor: 700 } }],
  ["missing channel", { ...summary, salesByChannel: channels.slice(1) }],
  ["channels out of order", { ...summary, salesByChannel: [channels[1], channels[0], channels[2], channels[3]] }],
  ["unknown channel", { ...summary, salesByChannel: channels.map((row, i) => i === 2 ? { ...row, channel: "takeaway" } : row) }],
  ["unknown method", { ...summary, salesByMethod: methods.map((row, i) => i === 2 ? { ...row, method: "wire" } : row) }],
  ["money with a fraction", { ...summary, totals: { ...summary.totals, salesMinor: 24600.5 } }],
  ["negative money", { ...summary, ordersPaid: { amountMinor: -1, count: 4 } }],
  ["unsafe integer", { ...summary, deliveriesSettled: { cashCollectedMinor: 2 ** 53, count: 1 } }],
  ["fees without orders", { ...summary, deliveryFees: { amountMinor: 3000, orderCount: 0 } }],
  ["more fee orders than paid orders", { ...summary, deliveryFees: { amountMinor: 3000, orderCount: 5 } }],
  ["paid orders without money", { ...summary, ordersPaid: { amountMinor: 0, count: 4 } }],
  ["bad currency", { ...summary, currency: "mxn" }],
  ["bad zone", { ...summary, timeZone: "Mars/Olympus" }],
  ["bad date", { ...summary, date: "2026-13-01" }],
  ["extra key", { ...summary, extra: 1 }],
  ["missing key", Object.fromEntries(Object.entries(summary).filter(([key]) => key !== "cancellations"))],
  ["too many shifts", { ...summary, shifts: Array.from({ length: 51 }, () => summary.shifts[0]) }],
  ["open shift with a close time", { ...summary, shifts: [{ ...summary.shifts[1], closedAt: "2026-10-05T16:00:00.000Z" }] }],
  ["closed register without a count", { ...summary, shifts: [{ ...summary.shifts[0],
    registers: [{ ...closedRegister, countedClosingBalanceMinor: null }] }] }],
  ["closed register with a wrong difference", { ...summary, shifts: [{ ...summary.shifts[0],
    registers: [{ ...closedRegister, differenceMinor: -199 }] }] }],
  ["open register with a count", { ...summary, shifts: [{ ...summary.shifts[1],
    registers: [{ ...openRegister, countedClosingBalanceMinor: 100 }] }] }],
  ["unknown movement type", { ...summary, shifts: [{ ...summary.shifts[0], registers: [{ ...closedRegister,
    movements: [{ amountMinor: 1, count: 1, direction: "in", type: "gift" }] }] }] }],
  ["zero-count movement", { ...summary, shifts: [{ ...summary.shifts[0], registers: [{ ...closedRegister,
    movements: [{ amountMinor: 1, count: 0, direction: "in", type: "cash_in" }] }] }] }],
  ["bad shift id", { ...summary, shifts: [{ ...summary.shifts[0], shiftId: "nope" }] }],
  ["bad timestamp", { ...summary, shifts: [{ ...summary.shifts[0], openedAt: "2026-10-05T08:00:00Z" }] }],
  ["wrong scope", { ...summary, scope: { restaurantId: scope.restaurantId } }],
  ["null", null],
];
for (const [name, value] of mutated) expect(parseBranchDaySummaryV1(value) === undefined, `summary rejects: ${name}`);

// Hostile objects: accessor properties and prototype pollution must not parse.
const accessor = { ...summary };
Object.defineProperty(accessor, "currency", { enumerable: true, get: () => "MXN" });
expect(parseBranchDaySummaryV1(accessor) === undefined, "summary rejects accessor properties");
expect(parseBranchDaySummaryV1(Object.assign(Object.create({ inherited: true }), summary)) === undefined,
  "summary rejects a non-plain prototype");

// --- BranchRangeSummaryV1 ---
expect(BRANCH_RANGE_SUMMARY_MAX_DAYS === 31, "range max days is 31");
const rangeRequest = { from: "2026-10-07", schemaVersion: 1, scope, to: "2026-10-09" } as const;
expect(parseBranchRangeSummaryRequestV1(rangeRequest) !== undefined, "exact range request parses");
expect(parseBranchRangeSummaryRequestV1({ ...rangeRequest, from: "2026-10-07", to: "2026-10-07" }) !== undefined,
  "1-day range request parses");
expect(parseBranchRangeSummaryRequestV1({ ...rangeRequest, from: "2026-10-01", to: "2026-10-31" }) !== undefined,
  "31-day range request parses");
for (const invalid of [
  { ...rangeRequest, from: "2026-10-01", to: "2026-11-01" },
  { ...rangeRequest, from: "2026-10-10", to: "2026-10-09" },
  { ...rangeRequest, from: "2026-02-30", to: "2026-03-01" },
  { ...rangeRequest, from: "2026-02-28", to: "2026-02-30" },
  { ...rangeRequest, from: "1999-12-31", to: "2000-01-01" },
  { ...rangeRequest, schemaVersion: 2 },
  { ...rangeRequest, extra: true },
  { from: "2026-10-07", schemaVersion: 1, scope },
  { ...rangeRequest, scope: { ...scope, branchId: "x" } },
  null,
  [],
]) expect(parseBranchRangeSummaryRequestV1(invalid) === undefined, "range request rejects invalid shapes");

const day1 = {
  ...empty,
  date: "2026-10-07",
  ordersPaid: { amountMinor: 60000, averageMinor: 30000, count: 2 },
  salesByChannel: channels.map((row) => row.channel === "counter"
    ? { ...row, amountMinor: 130000, paymentCount: 4, tipMinor: 500 }
    : { ...row, amountMinor: 0, paymentCount: 0, tipMinor: 0 }),
  salesByMethod: methods.map((row) => row.method === "cash"
    ? { ...row, amountMinor: 130000, paymentCount: 4, tipMinor: 500 }
    : { ...row, amountMinor: 0, paymentCount: 0, tipMinor: 0 }),
  totals: { cashTipsMinor: 500, paymentCount: 4, salesMinor: 130000, tipsMinor: 500 },
};
const day2 = { ...empty, date: "2026-10-08", ordersPaid: { amountMinor: 0, averageMinor: null, count: 0 } };
const day3 = {
  ...empty,
  date: "2026-10-09",
  ordersPaid: { amountMinor: 100000, averageMinor: 100000, count: 1 },
  salesByChannel: channels.map((row) => row.channel === "counter"
    ? { ...row, amountMinor: 50000, paymentCount: 1, tipMinor: 0 }
    : { ...row, amountMinor: 0, paymentCount: 0, tipMinor: 0 }),
  salesByMethod: methods.map((row) => row.method === "cash"
    ? { ...row, amountMinor: 50000, paymentCount: 1, tipMinor: 0 }
    : { ...row, amountMinor: 0, paymentCount: 0, tipMinor: 0 }),
  totals: { cashTipsMinor: 0, paymentCount: 1, salesMinor: 50000, tipsMinor: 0 },
};
const rangeSummary = {
  currency: "MXN",
  days: [day1, day2, day3],
  from: "2026-10-07",
  schemaVersion: 1,
  scope,
  timeZone: "America/Hermosillo",
  to: "2026-10-09",
  totals: {
    averageMinor: 53333,
    cashTipsMinor: 500,
    ordersPaid: 3,
    ordersPaidAmountMinor: 160000,
    paymentCount: 5,
    salesMinor: 180000,
    tipsMinor: 500,
  },
};

const parsedRange = parseBranchRangeSummaryV1(rangeSummary);
expect(parsedRange !== undefined, "coherent range summary parses");
expect(parsedRange?.days.length === 3 && parsedRange.totals.averageMinor === 53333
  && parsedRange.totals.ordersPaid === 3 && parsedRange.totals.ordersPaidAmountMinor === 160000,
"parsed range keeps exact totals");
expect(Object.isFrozen(parsedRange) && Object.isFrozen(parsedRange?.days) && Object.isFrozen(parsedRange?.totals),
  "parsed range summary is frozen");

// Half-up rounding with BigInt: 100001 / 3 = 33333.666... -> 33334.
const halfUpDay = {
  ...day1,
  date: "2026-10-07",
  ordersPaid: { amountMinor: 100001, averageMinor: 33334, count: 3 },
};
expect(parseBranchRangeSummaryV1({
  ...rangeSummary,
  days: [halfUpDay],
  from: "2026-10-07",
  to: "2026-10-07",
  totals: {
    averageMinor: 33334, cashTipsMinor: 500, ordersPaid: 3, ordersPaidAmountMinor: 100001,
    paymentCount: 4, salesMinor: 130000, tipsMinor: 500,
  },
}) !== undefined, "half-up averageMinor parses");

// Empty 1-day range has averageMinor: null.
expect(parseBranchRangeSummaryV1({
  ...rangeSummary,
  days: [day2],
  from: "2026-10-08",
  to: "2026-10-08",
  totals: {
    averageMinor: null, cashTipsMinor: 0, ordersPaid: 0, ordersPaidAmountMinor: 0,
    paymentCount: 0, salesMinor: 0, tipsMinor: 0,
  },
}) !== undefined, "empty range summary parses with null averageMinor");

const mutatedRange: readonly [string, unknown][] = [
  ["from > to", { ...rangeSummary, from: "2026-10-09", to: "2026-10-07" }],
  ["invalid calendar date", { ...rangeSummary, from: "2026-02-30", to: "2026-03-01" }],
  ["missing day", { ...rangeSummary, days: [day1, day3] }],
  ["days out of order", { ...rangeSummary, days: [day3, day2, day1] }],
  ["day date gap", { ...rangeSummary, days: [day1, { ...day2, date: "2026-10-09" }, day3] }],
  ["day scope mismatch", { ...rangeSummary, days: [{ ...day1, scope: { ...scope, branchId: id("99") } }, day2, day3] }],
  ["day currency mismatch", { ...rangeSummary, days: [day1, { ...day2, currency: "USD" }, day3] }],
  ["day timeZone mismatch", { ...rangeSummary, days: [day1, { ...day2, timeZone: "UTC" }, day3] }],
  ["salesMinor drift", { ...rangeSummary, totals: { ...rangeSummary.totals, salesMinor: 180001 } }],
  ["tipsMinor drift", { ...rangeSummary, totals: { ...rangeSummary.totals, tipsMinor: 501 } }],
  ["cashTipsMinor drift", { ...rangeSummary, totals: { ...rangeSummary.totals, cashTipsMinor: 499 } }],
  ["paymentCount drift", { ...rangeSummary, totals: { ...rangeSummary.totals, paymentCount: 4 } }],
  ["ordersPaid drift", { ...rangeSummary, totals: { ...rangeSummary.totals, ordersPaid: 2 } }],
  ["ordersPaidAmountMinor drift", { ...rangeSummary, totals: { ...rangeSummary.totals, ordersPaidAmountMinor: 160001 } }],
  ["averageMinor from salesMinor instead of ordersPaidAmountMinor", { ...rangeSummary, totals: { ...rangeSummary.totals, averageMinor: 60000 } }],
  ["averageMinor null when ordersPaid > 0", { ...rangeSummary, totals: { ...rangeSummary.totals, averageMinor: null } }],
  ["averageMinor non-null when ordersPaid === 0", {
    ...rangeSummary, days: [day2], from: "2026-10-08", to: "2026-10-08",
    totals: { averageMinor: 0, cashTipsMinor: 0, ordersPaid: 0, ordersPaidAmountMinor: 0, paymentCount: 0, salesMinor: 0, tipsMinor: 0 },
  }],
  ["unsafe integer", { ...rangeSummary, totals: { ...rangeSummary.totals, salesMinor: 2 ** 53 } }],
  ["float averageMinor", { ...rangeSummary, totals: { ...rangeSummary.totals, averageMinor: 53333.5 } }],
  ["extra key", { ...rangeSummary, truncated: false }],
  ["missing key", Object.fromEntries(Object.entries(rangeSummary).filter(([key]) => key !== "totals"))],
  ["null", null],
];
for (const [name, value] of mutatedRange) {
  expect(parseBranchRangeSummaryV1(value) === undefined, `range summary rejects: ${name}`);
}

const rangeAccessor = { ...rangeSummary };
Object.defineProperty(rangeAccessor, "currency", { enumerable: true, get: () => "MXN" });
expect(parseBranchRangeSummaryV1(rangeAccessor) === undefined, "range summary rejects accessor properties");
expect(parseBranchRangeSummaryV1(Object.assign(Object.create({ inherited: true }), rangeSummary)) === undefined,
  "range summary rejects a non-plain prototype");
