import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fetchEntries, loadLock } from "./fetch-runtime.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const GOOD_URL = "https://nodejs.org/dist/fixture/runtime.zip";

// Fake fetch: never touches the network. `body` is an array of chunks or an async generator factory.
function fakeFetch({ chunks = [], status = 200, url = "", failAfter = null } = {}) {
  const calls = { count: 0 };
  async function fetchImpl() {
    calls.count += 1;
    return {
      status,
      ok: status >= 200 && status < 300,
      url,
      body: {
        async *[Symbol.asyncIterator]() {
          for (let index = 0; index < chunks.length; index += 1) {
            if (failAfter !== null && index === failAfter) throw new Error("connection reset");
            yield chunks[index];
          }
        },
      },
    };
  }
  return { calls, fetchImpl };
}

async function tempDest(t) {
  const directory = await mkdtemp(join(tmpdir(), "ol60-fetch-runtime-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

const lockWith = (entry) => ({ schemaVersion: 1, platform: "windows-x64", entries: [entry] });
const baseEntry = { id: "runtime", name: "Fixture runtime", version: "1.0.0", file: "runtime.zip", license: "MIT", url: GOOD_URL };

async function rejectsWith(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    return true;
  });
}

test("downloads and keeps the artifact when the SHA-256 matches", async (t) => {
  const payload = Buffer.from("verified runtime bytes\n");
  const { calls, fetchImpl } = fakeFetch({ chunks: [payload.subarray(0, 5), payload.subarray(5)], url: GOOD_URL });
  const destDir = await tempDest(t);
  const entry = { ...baseEntry, sha256: sha256(payload) };

  const [result] = await fetchEntries({ lock: lockWith(entry), destDir, ids: [entry.id], fetchImpl });

  assert.equal(result.sha256, sha256(payload));
  assert.equal(result.bytes, payload.length);
  assert.deepEqual(await readFile(join(destDir, entry.file)), payload);
  assert.deepEqual(await readdir(destDir), [entry.file]);
  assert.equal(calls.count, 1);
});

test("accepts an uppercase sha256 by normalizing to lowercase", async (t) => {
  const payload = Buffer.from("upper\n");
  const { fetchImpl } = fakeFetch({ chunks: [payload] });
  const destDir = await tempDest(t);
  const entry = { ...baseEntry, sha256: sha256(payload).toUpperCase() };
  const [result] = await fetchEntries({ lock: lockWith(entry), destDir, ids: [entry.id], fetchImpl });
  assert.equal(result.sha256, sha256(payload));
});

test("aborts and leaves no file when the SHA-256 does not match", async (t) => {
  const { fetchImpl } = fakeFetch({ chunks: [Buffer.from("tampered\n")] });
  const destDir = await tempDest(t);
  const entry = { ...baseEntry, sha256: sha256(Buffer.from("something else")) };

  await assert.rejects(fetchEntries({ lock: lockWith(entry), destDir, ids: [entry.id], fetchImpl }), (error) => {
    assert.equal(error.code, "RELEASE_HASH_MISMATCH");
    assert.match(error.message, /expected [0-9a-f]{64}, got [0-9a-f]{64}/u);
    return true;
  });
  assert.deepEqual(await readdir(destDir), []);
});

test("refuses an unknown entry id without downloading", async (t) => {
  const { calls, fetchImpl } = fakeFetch();
  const destDir = await tempDest(t);
  const entry = { ...baseEntry, sha256: sha256("x") };
  await assert.rejects(fetchEntries({ lock: lockWith(entry), destDir, ids: ["ghost"], fetchImpl }), (error) => {
    assert.equal(error.code, "RELEASE_UNKNOWN_ENTRY");
    assert.match(error.message, /ghost/u);
    return true;
  });
  assert.equal(calls.count, 0);
});

test("refuses null sha256 and malformed sha256 with distinct errors", async (t) => {
  const { calls, fetchImpl } = fakeFetch();
  const destDir = await tempDest(t);
  const nullEntry = { ...baseEntry, sha256: null, todo: "TODO-verify" };
  await assert.rejects(fetchEntries({ lock: lockWith(nullEntry), destDir, ids: [nullEntry.id], fetchImpl }), (error) => {
    assert.equal(error.code, "RELEASE_MISSING_SHA256");
    assert.match(error.message, /TODO-verify/u);
    return true;
  });
  const badEntry = { ...baseEntry, sha256: "xyz" };
  await rejectsWith(fetchEntries({ lock: lockWith(badEntry), destDir, ids: [badEntry.id], fetchImpl }), "RELEASE_INVALID_SHA256");
  assert.equal(calls.count, 0);
});

test("refuses non-https URLs and hosts outside the allowlist", async (t) => {
  const { calls, fetchImpl } = fakeFetch();
  const destDir = await tempDest(t);
  for (const [url, code] of [
    ["http://nodejs.org/dist/runtime.zip", "RELEASE_INVALID_URL"],
    ["http://127.0.0.1:1/runtime.zip", "RELEASE_INVALID_URL"],
    ["https://evil.example.com/runtime.zip", "RELEASE_HOST_NOT_ALLOWED"],
  ]) {
    const entry = { ...baseEntry, url, sha256: sha256("x") };
    await rejectsWith(fetchEntries({ lock: lockWith(entry), destDir, ids: [entry.id], fetchImpl }), code);
  }
  assert.equal(calls.count, 0);
});

test("refuses file names that traverse or are unsafe", async (t) => {
  const { calls, fetchImpl } = fakeFetch();
  const destDir = await tempDest(t);
  for (const file of ["../escape.zip", "..\\escape.zip", "sub/file.zip", ".", "..", "", "a b.zip"]) {
    const entry = { ...baseEntry, file, sha256: sha256("x") };
    await rejectsWith(fetchEntries({ lock: lockWith(entry), destDir, ids: [entry.id], fetchImpl }), "RELEASE_INVALID_FILENAME");
  }
  assert.equal(calls.count, 0);
});

test("refuses a redirect that lands on a non-https or non-allowlisted URL", async (t) => {
  const destDir = await tempDest(t);
  const entry = { ...baseEntry, sha256: sha256("x") };
  for (const url of ["https://evil.example.com/x.zip", "http://nodejs.org/x.zip"]) {
    const { fetchImpl } = fakeFetch({ chunks: [Buffer.from("x")], url });
    await assert.rejects(fetchEntries({ lock: lockWith(entry), destDir, ids: [entry.id], fetchImpl }));
  }
  assert.deepEqual(await readdir(destDir), []);
});

test("refuses a non-200 HTTP status and leaves no file", async (t) => {
  const { fetchImpl } = fakeFetch({ status: 404 });
  const destDir = await tempDest(t);
  const entry = { ...baseEntry, sha256: sha256("x") };
  await rejectsWith(fetchEntries({ lock: lockWith(entry), destDir, ids: [entry.id], fetchImpl }), "RELEASE_HTTP_STATUS");
  assert.deepEqual(await readdir(destDir), []);
});

test("deletes the .part file when the download fails midway", async (t) => {
  const { fetchImpl } = fakeFetch({ chunks: [Buffer.from("aaa"), Buffer.from("bbb")], failAfter: 1 });
  const destDir = await tempDest(t);
  const entry = { ...baseEntry, sha256: sha256("x") };
  await rejectsWith(fetchEntries({ lock: lockWith(entry), destDir, ids: [entry.id], fetchImpl }), "RELEASE_DOWNLOAD_FAILED");
  assert.deepEqual(await readdir(destDir), []);
});

test("the real third-party.lock.json: gotrue is refused, every other entry validates without downloading", async (t) => {
  const lock = await loadLock();
  const destDir = await tempDest(t);
  const { calls, fetchImpl } = fakeFetch({ chunks: [Buffer.from("not the pinned bytes")] });

  await rejectsWith(fetchEntries({ lock, destDir, ids: ["gotrue"], fetchImpl }), "RELEASE_MISSING_SHA256");
  assert.equal(calls.count, 0);

  for (const entry of lock.entries.filter((candidate) => candidate.id !== "gotrue")) {
    // Bytes differ from the pin, so a hash mismatch proves validation passed and nothing was kept.
    await rejectsWith(fetchEntries({ lock, destDir, ids: [entry.id], fetchImpl }), "RELEASE_HASH_MISMATCH");
  }
  assert.equal(calls.count, lock.entries.length - 1);
  assert.deepEqual(await readdir(destDir), []);
});
