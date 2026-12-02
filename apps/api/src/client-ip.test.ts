import assert from "node:assert/strict";
import test from "node:test";

import { resolveClientIp } from "./client-ip.js";

test("local trusts CF-Connecting-IP only when the TCP peer is loopback", () => {
  const loopback = {
    headers: { "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.9" },
    socket: { remoteAddress: "127.0.0.1" },
  };
  assert.equal(resolveClientIp(loopback, false, 1, "local"), "203.0.113.7");
  assert.equal(resolveClientIp({ ...loopback, socket: { remoteAddress: "::1" } }, false, 1, "local"), "203.0.113.7");
  assert.equal(resolveClientIp({ ...loopback, socket: { remoteAddress: "::ffff:127.0.0.1" } }, false, 1, "local"), "203.0.113.7");
});

test("a fake CF-Connecting-IP from a non-loopback address never changes the rate limit key", () => {
  const request = {
    headers: { "cf-connecting-ip": "203.0.113.7" },
    socket: { remoteAddress: "10.0.0.5" },
  };
  assert.equal(resolveClientIp(request, false, 1, "local"), "10.0.0.5");
  assert.equal(resolveClientIp(request, true, 1, "local"), "10.0.0.5");
});

test("local ignores malformed, oversized or missing CF-Connecting-IP", () => {
  const request = { headers: {}, socket: { remoteAddress: "127.0.0.1" } };
  assert.equal(resolveClientIp(request, false, 1, "local"), "127.0.0.1");
  assert.equal(resolveClientIp({ ...request, headers: { "cf-connecting-ip": "not-an-ip" } }, false, 1, "local"), "127.0.0.1");
  assert.equal(resolveClientIp({ ...request, headers: { "cf-connecting-ip": "a".repeat(129) } }, false, 1, "local"), "127.0.0.1");
});

test("hosted and selfhost keep the previous forwarded-for contract and never read CF-Connecting-IP", () => {
  const request = {
    headers: { "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.9, 10.0.0.5" },
    socket: { remoteAddress: "127.0.0.1" },
  };
  for (const mode of ["hosted", "selfhost"] as const) {
    assert.equal(resolveClientIp(request, false, 1, mode), "127.0.0.1");
    assert.equal(resolveClientIp(request, true, 1, mode), "10.0.0.5");
    assert.equal(resolveClientIp(request, true, 2, mode), "198.51.100.9");
  }
});
