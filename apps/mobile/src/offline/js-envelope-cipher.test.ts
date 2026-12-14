import assert from "node:assert/strict";
import test from "node:test";

import { createJsEnvelopeCipher, deriveJsScopeEnvelopeKey } from "./js-envelope-cipher.js";
import {
  bytesToHex,
  createWebCryptoEnvelopeCipher,
  deriveScopeEnvelopeKey,
  hexToBytes,
  MobileScopeEnvelopeError,
  SCOPE_ENVELOPE_IV_BYTES,
  utf8Encode,
} from "./sync-envelope.js";

const subtle = globalThis.crypto.subtle;
const DEK = Uint8Array.from({ length: 32 }, (_, index) => (index * 7 + 1) & 0xff);
const AAD = "11111111-1111-4111-8111-111111111111|22222222-2222-4222-8222-222222222222|device-1|1";
const PLAINTEXT = JSON.stringify({ outbox: [], replica: [], scope: { cursor: "c1" } });
const IV = Uint8Array.from({ length: SCOPE_ENVELOPE_IV_BYTES }, (_, index) => index + 1);

function jsCipher(derivedKey: Uint8Array) {
  return createJsEnvelopeCipher({
    randomBytes: (): Promise<Uint8Array> => Promise.resolve(IV.slice()),
    rawKey: (): Promise<Uint8Array> => Promise.resolve(derivedKey),
  });
}

function webCryptoCipher(derivedKey: Uint8Array) {
  return createWebCryptoEnvelopeCipher({
    rawKey: (): Promise<Uint8Array> => Promise.resolve(derivedKey),
    subtle,
  });
}

test("deriveJsScopeEnvelopeKey matches WebCrypto HKDF-SHA256", async () => {
  const expected = await deriveScopeEnvelopeKey(subtle, DEK);
  const actual = deriveJsScopeEnvelopeKey(DEK);
  assert.equal(bytesToHex(actual), bytesToHex(expected));
});

test("deriveJsScopeEnvelopeKey rejects a key of the wrong size", () => {
  assert.throws(
    () => deriveJsScopeEnvelopeKey(new Uint8Array(16)),
    (error: unknown) => error instanceof MobileScopeEnvelopeError && error.code === "ENCRYPTION_UNAVAILABLE",
  );
});

test("JS ciphertext is decrypted by WebCrypto with the same AAD", async () => {
  const derived = deriveJsScopeEnvelopeKey(DEK);
  const sealed = await jsCipher(derived).encrypt(PLAINTEXT, AAD, 1);
  const opened = await webCryptoCipher(derived).decrypt(sealed, AAD, 1);
  assert.equal(opened, PLAINTEXT);
});

test("WebCrypto ciphertext is decrypted by the JS cipher", async () => {
  const derived = deriveJsScopeEnvelopeKey(DEK);
  const sealed = await webCryptoCipher(derived).encrypt(PLAINTEXT, AAD, 1);
  const opened = await jsCipher(derived).decrypt(sealed, AAD, 1);
  assert.equal(opened, PLAINTEXT);
});

test("both ciphers produce the same sealed bytes for the same IV", async () => {
  const derived = deriveJsScopeEnvelopeKey(DEK);
  const jsSealed = await jsCipher(derived).encrypt(PLAINTEXT, AAD, 1);
  const webSealed = await createWebCryptoEnvelopeCipher({
    randomBytes: () => IV.slice(),
    rawKey: () => Promise.resolve(derived),
    subtle,
  }).encrypt(PLAINTEXT, AAD, 1);
  assert.deepEqual(jsSealed, webSealed);
});

test("a different AAD fails authentication as STATE_CORRUPT", async () => {
  const derived = deriveJsScopeEnvelopeKey(DEK);
  const sealed = await jsCipher(derived).encrypt(PLAINTEXT, AAD, 1);
  await assert.rejects(
    jsCipher(derived).decrypt(sealed, AAD.replace("device-1", "device-2"), 1),
    (error: unknown) => error instanceof MobileScopeEnvelopeError && error.code === "STATE_CORRUPT",
  );
});

test("a tampered tag fails authentication as STATE_CORRUPT", async () => {
  const derived = deriveJsScopeEnvelopeKey(DEK);
  const sealed = await jsCipher(derived).encrypt(PLAINTEXT, AAD, 1);
  const bytes = hexToBytes(sealed.ciphertext);
  bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0x01;
  await assert.rejects(
    jsCipher(derived).decrypt({ ciphertext: bytesToHex(bytes), iv: sealed.iv }, AAD, 1),
    (error: unknown) => error instanceof MobileScopeEnvelopeError && error.code === "STATE_CORRUPT",
  );
});

test("a short nonce is rejected as ENCRYPTION_UNAVAILABLE", async () => {
  const derived = deriveJsScopeEnvelopeKey(DEK);
  const cipher = createJsEnvelopeCipher({
    randomBytes: (): Promise<Uint8Array> => Promise.resolve(new Uint8Array(8)),
    rawKey: (): Promise<Uint8Array> => Promise.resolve(derived),
  });
  await assert.rejects(
    cipher.encrypt(PLAINTEXT, AAD, 1),
    (error: unknown) => error instanceof MobileScopeEnvelopeError && error.code === "ENCRYPTION_UNAVAILABLE",
  );
});

test("the JS cipher keeps non-ASCII plaintext intact", async () => {
  const derived = deriveJsScopeEnvelopeKey(DEK);
  const text = JSON.stringify({ note: "sin cebolla ✍️ mesero 2", price: 12900 });
  const sealed = await jsCipher(derived).encrypt(text, AAD, 1);
  assert.equal(utf8Encode(text).length > 0, true);
  assert.equal(await webCryptoCipher(derived).decrypt(sealed, AAD, 1), text);
});
