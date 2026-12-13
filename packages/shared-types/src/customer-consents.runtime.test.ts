import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { CUSTOMER_CONSENT_TEXTS, parseCustomerConsentMutationResultV1, parseCustomerConsentStateV1, parseCustomerConsentsQueryV1, parseRecordCustomerConsentCommandV1 } from "./customer-consents.js";

const id = "123e4567-e89b-42d3-a456-426614174000";
const command = { schemaVersion: 1, restaurantId: id, customerId: id, channel: "marketing_email", state: "granted", deviceId: id,
  occurredAt: "2026-12-01T12:00:00Z", idempotencyKey: id, textVersion: "1", textHash: CUSTOMER_CONSENT_TEXTS.marketing_email.sha256 };
assert.ok(parseRecordCustomerConsentCommandV1(command));
assert.equal(parseRecordCustomerConsentCommandV1({ ...command, state: "revoked" }), undefined);
assert.equal(parseRecordCustomerConsentCommandV1({ ...command, extra: true }), undefined);
assert.equal(parseRecordCustomerConsentCommandV1({ ...command, occurredAt: "2026-02-30T12:00:00Z" }), undefined);
const channels = ["marketing_email", "marketing_whatsapp", "marketing_sms"].map((channel) => ({ channel, state: null, allowed: false, textVersion: null, occurredAt: null, receivedAt: null }));
const response = { status: "ok", schemaVersion: 1, restaurantId: id, customerId: id, channels, events: [], nextCursor: null };
assert.ok(parseCustomerConsentStateV1(response));
assert.equal(parseCustomerConsentStateV1({ ...response, channels: channels.slice(0, 2) }), undefined);
assert.equal(parseCustomerConsentStateV1({ ...response, channels: [{ ...channels[0], allowed: true }, ...channels.slice(1)] }), undefined);

// The versioned text is the legal evidence behind (text_version, text_hash): recompute every hash.
for (const [channel, entry] of Object.entries(CUSTOMER_CONSENT_TEXTS)) {
  assert.equal(createHash("sha256").update(entry.text, "utf8").digest("hex"), entry.sha256, channel);
}
assert.equal(parseRecordCustomerConsentCommandV1({ ...command, textHash: "0".repeat(64) }), undefined);
assert.equal(parseRecordCustomerConsentCommandV1({ ...command, textVersion: "2" }), undefined);

const query = { schemaVersion: 1, restaurantId: id, customerId: id };
assert.ok(parseCustomerConsentsQueryV1(query));
assert.ok(parseCustomerConsentsQueryV1({ ...query, limit: 50 }));
assert.ok(parseCustomerConsentsQueryV1({ ...query, limit: null, cursor: null }));
assert.equal(parseCustomerConsentsQueryV1({ ...query, limit: 0 }), undefined);
assert.equal(parseCustomerConsentsQueryV1({ ...query, limit: 51 }), undefined);
assert.equal(parseCustomerConsentsQueryV1({ ...query, limit: 2.5 }), undefined);
assert.equal(parseCustomerConsentsQueryV1({ ...query, cursor: "v1|x|y" }), undefined);
assert.equal(parseCustomerConsentsQueryV1({ ...query, extra: 1 }), undefined);
assert.ok(parseCustomerConsentsQueryV1({ ...query, cursor: "v1|2026-12-01T12:00:00.000000Z|" + id }));

const mutation = { status: "ok", schemaVersion: 1, restaurantId: id, customerId: id, eventId: id, channel: "marketing_email",
  state: "granted", allowed: true, textVersion: "1", textHash: CUSTOMER_CONSENT_TEXTS.marketing_email.sha256,
  occurredAt: "2026-12-12T10:00:00.000Z", receivedAt: "2026-12-12T10:00:01.000Z", reason: null };
assert.ok(parseCustomerConsentMutationResultV1(mutation));
assert.equal(parseCustomerConsentMutationResultV1({ ...mutation, allowed: false }), undefined);
assert.equal(parseCustomerConsentMutationResultV1({ ...mutation, state: "revoked" }), undefined);
assert.equal(parseCustomerConsentMutationResultV1({ ...mutation, receivedAt: "2026-12-12T10:00:01Z" }), undefined);
assert.equal(parseCustomerConsentMutationResultV1({ ...mutation, extra: true }), undefined);
