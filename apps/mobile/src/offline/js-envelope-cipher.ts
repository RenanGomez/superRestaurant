/**
 * AES-256-GCM envelope cipher for runtimes without `crypto.subtle` (Hermes on
 * React Native). It produces the exact same wire format as
 * `createWebCryptoEnvelopeCipher` so an envelope written on one runtime is
 * readable on the other:
 *
 * - key: HKDF-SHA256(DEK, salt = empty, info = SCOPE_ENVELOPE_HKDF_INFO), 32 bytes
 * - nonce: 12 bytes; ciphertext is `AES-GCM(plaintext) || 16-byte tag`
 * - AAD: UTF-8 of `${restaurantId}|${branchId}|${deviceId}|${keyVersion}`
 *
 * The primitives come from `@noble/ciphers` and `@noble/hashes` (audited, pure
 * JS, no native module) instead of a hand-rolled implementation. The random
 * nonce is injected because Hermes also lacks `crypto.getRandomValues`.
 */
import { gcm } from "@noble/ciphers/aes.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

import {
  bytesToHex,
  hexToBytes,
  MobileScopeEnvelopeError,
  SCOPE_ENVELOPE_HKDF_INFO,
  SCOPE_ENVELOPE_IV_BYTES,
  SCOPE_ENVELOPE_KEY_BYTES,
  SCOPE_ENVELOPE_TAG_BYTES,
  utf8Decode,
  utf8Encode,
  type MobileSyncEnvelopeCipher,
  type MobileScopeEnvelopeCiphertext,
} from "./sync-envelope.js";

export interface JsEnvelopeCipherOptions {
  /** Raw 32-byte AES key material for one key version (already HKDF-derived). */
  readonly rawKey: (keyVersion: number) => Promise<Uint8Array>;
  /** 12-byte nonce source; the adapter passes `expo-crypto`'s random bytes. */
  readonly randomBytes: (length: number) => Promise<Uint8Array>;
}

/** HKDF-SHA256 with an empty salt and the fixed envelope `info`. */
export function deriveJsScopeEnvelopeKey(dekBytes: Uint8Array): Uint8Array {
  if (dekBytes.length !== SCOPE_ENVELOPE_KEY_BYTES) {
    throw new MobileScopeEnvelopeError("ENCRYPTION_UNAVAILABLE", "key");
  }
  return hkdf(
    sha256,
    dekBytes,
    new Uint8Array(0),
    utf8Encode(SCOPE_ENVELOPE_HKDF_INFO),
    SCOPE_ENVELOPE_KEY_BYTES,
  );
}

export function createJsEnvelopeCipher(options: JsEnvelopeCipherOptions): MobileSyncEnvelopeCipher {
  const keys = new Map<number, Promise<Uint8Array>>();

  const keyFor = (keyVersion: number): Promise<Uint8Array> => {
    const cached = keys.get(keyVersion);
    if (cached !== undefined) return cached;
    const imported = options.rawKey(keyVersion).then((raw) => {
      if (!(raw instanceof Uint8Array) || raw.length !== SCOPE_ENVELOPE_KEY_BYTES) {
        throw new MobileScopeEnvelopeError("ENCRYPTION_UNAVAILABLE", "key");
      }
      return raw;
    }).catch((error: unknown) => {
      // Never cache a rejected derivation: a transient keystore failure must
      // not poison every later read for the lifetime of this cipher.
      keys.delete(keyVersion);
      throw error;
    });
    keys.set(keyVersion, imported);
    return imported;
  };

  return Object.freeze({
    decrypt: async (
      envelope: MobileScopeEnvelopeCiphertext,
      aad: string,
      keyVersion: number,
    ): Promise<string> => {
      const key = await keyFor(keyVersion);
      const iv = hexToBytes(envelope.iv);
      if (iv.length !== SCOPE_ENVELOPE_IV_BYTES) {
        throw new MobileScopeEnvelopeError("STATE_CORRUPT", "iv");
      }
      const sealed = hexToBytes(envelope.ciphertext);
      if (sealed.length < SCOPE_ENVELOPE_TAG_BYTES) {
        throw new MobileScopeEnvelopeError("STATE_CORRUPT", "tag");
      }
      let plaintext: Uint8Array;
      try {
        plaintext = gcm(key, iv, utf8Encode(aad)).decrypt(sealed);
      } catch {
        // GCM authentication failure: report as corruption, never as a missing key.
        throw new MobileScopeEnvelopeError("STATE_CORRUPT", "tag");
      }
      return utf8Decode(plaintext);
    },
    encrypt: async (
      plaintext: string,
      aad: string,
      keyVersion: number,
    ): Promise<MobileScopeEnvelopeCiphertext> => {
      const key = await keyFor(keyVersion);
      const iv = await options.randomBytes(SCOPE_ENVELOPE_IV_BYTES);
      if (!(iv instanceof Uint8Array) || iv.length !== SCOPE_ENVELOPE_IV_BYTES) {
        throw new MobileScopeEnvelopeError("ENCRYPTION_UNAVAILABLE", "nonce");
      }
      const sealed = gcm(key, iv, utf8Encode(aad)).encrypt(utf8Encode(plaintext));
      return Object.freeze({ ciphertext: bytesToHex(sealed), iv: bytesToHex(iv) });
    },
  });
}
