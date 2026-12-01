import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { CUSTOMER_CONSENT_TEXTS, parseCustomerConsentStateV1, parseRecordCustomerConsentCommandV1 } from "./customer-consents.js";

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
