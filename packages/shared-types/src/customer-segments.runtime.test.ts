import {
  CUSTOMER_SEGMENTS_LIMIT_DEFAULT,
  CUSTOMER_SEGMENTS_LIMIT_MAX,
  CUSTOMER_SEGMENTS_MAX_DAYS,
  CUSTOMER_SEGMENTS_MIN_ORDERS_DEFAULT,
  CUSTOMER_SEGMENTS_MIN_ORDERS_MAX,
  CUSTOMER_SEGMENTS_MIN_ORDERS_MIN,
  CUSTOMER_SEGMENTS_SCHEMA_VERSION,
  CUSTOMER_SEGMENT_CHANNELS,
  CUSTOMER_SEGMENT_CODES,
  parseCustomerDirectorySegmentPageV1,
  parseCustomerDirectorySegmentQueryV1,
  parseCustomerSegmentsRequestV1,
  parseCustomerSegmentsV1,
  rolesSeeCustomerSegmentMoney,
} from "./index.js";

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

const restaurantId = "1e37ae13-8507-484c-969f-2176f77b7000";
const branchId = "23723e10-c0bf-49fd-9363-4f0e2c60e955";
const c1 = "11111111-1111-4111-8111-111111111111";
const c2 = "22222222-2222-4222-8222-222222222222";
const c3 = "33333333-3333-4333-8333-333333333333";

expect(CUSTOMER_SEGMENTS_SCHEMA_VERSION === 1, "schema version is 1");
expect(CUSTOMER_SEGMENTS_MAX_DAYS === 366, "max days is 366");
expect(CUSTOMER_SEGMENTS_MIN_ORDERS_DEFAULT === 3, "default minOrders is 3");
expect(CUSTOMER_SEGMENTS_MIN_ORDERS_MIN === 2 && CUSTOMER_SEGMENTS_MIN_ORDERS_MAX === 20, "minOrders bounds 2..20");
expect(CUSTOMER_SEGMENTS_LIMIT_DEFAULT === 50 && CUSTOMER_SEGMENTS_LIMIT_MAX === 200, "limit default 50, max 200");
expect(CUSTOMER_SEGMENT_CODES.join(",") === "new,recurring,inactive", "segment enum order");
expect(CUSTOMER_SEGMENT_CHANNELS.join(",") === "table,counter,takeout,delivery", "channel enum order");

// Request parser: valid shapes
const validReq = {
  branchId,
  from: "2026-01-01",
  restaurantId,
  schemaVersion: 1,
  to: "2026-12-31",
};
const parsedReq = parseCustomerSegmentsRequestV1(validReq);
expect(parsedReq !== undefined && parsedReq.branchId === branchId, "valid branch request parses");
expect(Object.isFrozen(parsedReq), "parsed request is frozen");

const leapYearReq = parseCustomerSegmentsRequestV1({
  branchId: null,
  cursor: "djF8MjAyNi0xMC0wN1QxNzowNTowMC4wMDAwMDBafDExMTExMTExLTExMTEtNDExMS04MTExLTExMTExMTExMTExMQ",
  from: "2024-01-01",
  limit: 200,
  minOrders: 20,
  restaurantId,
  schemaVersion: 1,
  segment: "recurring",
  to: "2024-12-31",
});
expect(leapYearReq !== undefined && leapYearReq.branchId === null && leapYearReq.minOrders === 20, "366-day leap year and null branchId parse");

// Request parser: invalid shapes fail closed
for (const invalid of [
  { ...validReq, from: "2026-01-01", to: "2027-01-02" }, // 367 days
  { ...validReq, from: "2026-05-10", to: "2026-05-09" }, // inverted
  { ...validReq, from: "2026-02-30" },
  { ...validReq, schemaVersion: 2 },
  { ...validReq, minOrders: 1 },
  { ...validReq, minOrders: 21 },
  { ...validReq, minOrders: 2.5 },
  { ...validReq, limit: 0 },
  { ...validReq, limit: 201 },
  { ...validReq, segment: "occasional" },
  { ...validReq, cursor: "bad cursor with spaces!" },
  { ...validReq, extra: true },
  null,
  [],
]) {
  expect(parseCustomerSegmentsRequestV1(invalid) === undefined, `request rejects ${JSON.stringify(invalid)}`);
}

// Response parser: valid unpaginated payload with phone
const itemNew = {
  averageMinor: 15000,
  customerId: c1,
  displayName: "Ana Nueva",
  dominantChannel: "delivery",
  lastPurchaseAt: "2026-10-07T18:00:00.000Z",
  ordersCount: 1,
  phone: "+52 662 111 2222",
  segment: "new",
  spentMinor: 15000,
};
const itemRecurring = {
  averageMinor: 33334,
  customerId: c2,
  displayName: "Luis Recurrente",
  dominantChannel: "counter",
  lastPurchaseAt: "2026-10-06T12:00:00.000Z",
  ordersCount: 3,
  segment: "recurring",
  spentMinor: 100001,
};
const itemInactive = {
  averageMinor: null,
  customerId: c3,
  displayName: "Marta Inactiva",
  dominantChannel: null,
  lastPurchaseAt: "2026-08-01T15:30:00.000Z",
  ordersCount: 0,
  segment: "inactive",
  spentMinor: 0,
};

const validResponse = {
  branchId,
  currency: "MXN",
  from: "2026-10-01",
  items: [itemNew, itemRecurring, itemInactive],
  nextCursor: null,
  restaurantId,
  schemaVersion: 1,
  timeZone: "America/Hermosillo",
  to: "2026-10-31",
  totalsBySegment: [
    { customers: 1, segment: "new" },
    { customers: 1, segment: "recurring" },
    { customers: 1, segment: "inactive" },
  ],
};

const parsed = parseCustomerSegmentsV1(validResponse);
expect(parsed !== undefined && parsed.items.length === 3, "valid response parses");
expect(Object.isFrozen(parsed) && Object.isFrozen(parsed?.items) && Object.isFrozen(parsed?.totalsBySegment), "response deeply frozen");
expect(parsed?.items[0]?.phone === "+52 662 111 2222" && parsed?.items[1]?.phone === undefined, "phone preserved when allowed");

// Response without phone allowed (viewer/auditor): rejects any item with phone
expect(parseCustomerSegmentsV1(validResponse, { allowPhone: false }) === undefined, "rejects phone when allowPhone=false");
const responseWithoutPhone = {
  ...validResponse,
  items: [
    {
      averageMinor: 15000,
      customerId: c1,
      displayName: "Ana Nueva",
      dominantChannel: "delivery",
      lastPurchaseAt: "2026-10-07T18:00:00.000Z",
      ordersCount: 1,
      segment: "new",
      spentMinor: 15000,
    },
    itemRecurring,
    itemInactive,
  ],
};
expect(parseCustomerSegmentsV1(responseWithoutPhone, { allowPhone: false }) !== undefined, "accepts response without phone when allowPhone=false");

// Paginated response: page 1 with nextCursor and page 2 with isCursorPage=true
const validPage1 = {
  ...validResponse,
  items: [itemNew, itemRecurring],
  nextCursor: "djF8MjAyNi0xMC0wNlQxMjowMDowMC4wMDAwMDBafDIyMjIyMjIyLTIyMjItNDIyMi04MjIyLTIyMjIyMjIyMjIyMg",
};
expect(parseCustomerSegmentsV1(validPage1) !== undefined, "valid page 1 with nextCursor parses");

const validPage2 = {
  ...validResponse,
  items: [itemInactive],
  nextCursor: null,
};
expect(parseCustomerSegmentsV1(validPage2, { isCursorPage: true }) !== undefined, "valid page 2 with isCursorPage=true parses");

// Fail-closed checks required by spec
// 1) Segment outside enum
expect(
  parseCustomerSegmentsV1({
    ...validResponse,
    items: [{ ...itemNew, segment: "occasional" }],
  }) === undefined,
  "rejects segment outside enum",
);

// 2) averageMinor incoherent with spentMinor / ordersCount
expect(
  parseCustomerSegmentsV1({
    ...validResponse,
    items: [itemNew, { ...itemRecurring, averageMinor: 33333 }, itemInactive],
  }) === undefined,
  "rejects incoherent averageMinor (floor instead of half-up)",
);
expect(
  parseCustomerSegmentsV1({
    ...validResponse,
    items: [itemNew, itemRecurring, { ...itemInactive, averageMinor: 0 }],
  }) === undefined,
  "rejects non-null averageMinor when ordersCount = 0",
);

// 3) totalsBySegment does not sum to listed items
expect(
  parseCustomerSegmentsV1({
    ...validResponse,
    totalsBySegment: [
      { customers: 2, segment: "new" },
      { customers: 1, segment: "recurring" },
      { customers: 1, segment: "inactive" },
    ],
  }) === undefined,
  "rejects totalsBySegment mismatch on unpaginated response",
);
expect(
  parseCustomerSegmentsV1({
    ...validPage1,
    totalsBySegment: [
      { customers: 0, segment: "new" },
      { customers: 1, segment: "recurring" },
      { customers: 1, segment: "inactive" },
    ],
  }) === undefined,
  "rejects page count exceeding totalsBySegment",
);

// 4) Non-null nextCursor when there are no more pages
expect(
  parseCustomerSegmentsV1({
    ...validResponse,
    nextCursor: "djF8MjAyNi0wOC0wMVQxNTozMDowMC4wMDAwMDBafDMzMzMzMzMzLTMzMzMtNDMzMy04MzMzLTMzMzMzMzMzMzMzMw",
  }) === undefined,
  "rejects non-null nextCursor when all total customers are already on the page",
);
expect(
  parseCustomerSegmentsV1({
    ...validResponse,
    items: [],
    nextCursor: "djF8MjAyNi0wOC0wMVQxNTozMDowMC4wMDAwMDBafDMzMzMzMzMzLTMzMzMtNDMzMy04MzMzLTMzMzMzMzMzMzMzMw",
    totalsBySegment: [
      { customers: 0, segment: "new" },
      { customers: 0, segment: "recurring" },
      { customers: 0, segment: "inactive" },
    ],
  }) === undefined,
  "rejects non-null nextCursor on empty page",
);

// 5) No email / address leakage, no out-of-order items, no duplicate customers, no 367-day range
expect(
  parseCustomerSegmentsV1({
    ...validResponse,
    items: [{ ...itemNew, email: "leak@example.com" }, itemRecurring, itemInactive],
  }) === undefined,
  "rejects extra email field",
);
expect(
  parseCustomerSegmentsV1({
    ...validResponse,
    items: [itemRecurring, itemNew, itemInactive],
  }) === undefined,
  "rejects unsorted items",
);
expect(
  parseCustomerSegmentsV1({
    ...validResponse,
    from: "2026-01-01",
    to: "2027-01-02",
  }) === undefined,
  "rejects 367-day period",
);

expect(parsed?.moneyVisible === true, "legacy response defaults to visible");
const hiddenResponse = { ...validResponse, moneyVisible: false, items: validResponse.items.map((item) => ({ ...item, spentMinor: null, averageMinor: null })) };
expect(parseCustomerSegmentsV1(hiddenResponse, { moneyVisible: false })?.moneyVisible === false, "hidden response parses");
expect(parseCustomerSegmentsV1({ ...validResponse, moneyVisible: false }) === undefined, "hidden amounts rejected");
expect(parseCustomerSegmentsV1({ ...hiddenResponse, moneyVisible: true }) === undefined, "visible null amounts rejected");
expect(parseCustomerSegmentsV1(validResponse, { moneyVisible: false }) === undefined, "expectation enforced");
expect(!rolesSeeCustomerSegmentMoney(["viewer", "auditor"]) && rolesSeeCustomerSegmentMoney(["manager"]), "roles restrict money");
expect(!rolesSeeCustomerSegmentMoney(null) && !rolesSeeCustomerSegmentMoney(new Proxy([], { get() { throw new Error("hostile"); } })), "hostile roles fail closed");

// --- Paginated all-history directory segmentation ---
const pageQuery = parseCustomerDirectorySegmentQueryV1({
  schemaVersion: 1, restaurantId, branchId, segment: "recurring", page: 2, pageSize: 20,
});
expect(pageQuery?.page === 2 && pageQuery.pageSize === 20 && pageQuery.segment === "recurring", "directory page query parses");
expect(parseCustomerDirectorySegmentQueryV1({ schemaVersion: 1, restaurantId, branchId, pageSize: 15 }) === undefined,
  "directory page query rejects unsupported page size");
expect(parseCustomerDirectorySegmentQueryV1({ schemaVersion: 1, restaurantId, branchId, page: 0 }) === undefined,
  "directory page query rejects page 0");
const directoryItem = {
  customerId: c1, displayName: "Ana", segment: "new", ordersCount: 1,
  spentMinor: 10_000, averageMinor: 10_000, lastPurchaseAt: "2026-12-01T18:00:00.000Z", dominantChannel: "delivery",
};
const directoryPage = {
  moneyVisible: true, schemaVersion: 1, restaurantId, branchId, currency: "MXN", timeZone: "America/Hermosillo",
  page: 1, pageSize: 10, totalItems: 1, totalPages: 1, items: [directoryItem],
  totalsBySegment: [
    { segment: "new", customers: 1 }, { segment: "recurring", customers: 0 }, { segment: "inactive", customers: 0 },
  ],
};
const parsedDirectoryPage = parseCustomerDirectorySegmentPageV1(directoryPage);
expect(parsedDirectoryPage?.items.length === 1 && parsedDirectoryPage.page === 1, "directory page parses");
expect(parseCustomerDirectorySegmentPageV1({ ...directoryPage, totalPages: 2 }) === undefined,
  "directory page rejects totalPages mismatch");
const noneItem = { ...directoryItem, segment: "none", ordersCount: 0, spentMinor: 0, averageMinor: null, lastPurchaseAt: null, dominantChannel: null };
expect(parseCustomerDirectorySegmentPageV1({ ...directoryPage, items: [noneItem] })?.items[0]?.segment === "none",
  "directory page accepts unclassified customer");
