import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fetchEntries } from "./fetch-runtime.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

async function artifactServer(payload, { status = 200 } = {}) {
  const requests = { count: 0 };
  const server = createServer((request, response) => {
    requests.count += 1;
    if (status !== 200) {
      response.writeHead(status);
      response.end("nope");
      return;
    }
    response.writeHead(200, { "content-type": "application/octet-stream", "content-length": payload.length });
    response.end(payload);
  });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address();
  return {
    requests,
    url: `http://127.0.0.1:${port}/artifact.bin`,
    close: () => new Promise((done) => server.close(done)),
  };
}

async function tempDest(t) {
  const directory = await mkdtemp(join(tmpdir(), "ol60-fetch-runtime-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function lockWith(entry) {
  return { schemaVersion: 1, platform: "windows-x64", entries: [entry] };
}

const baseEntry = {
  id: "runtime",
  name: "Fixture runtime",
  version: "1.0.0",
  file: "runtime.zip",
  license: "MIT",
};

test("downloads and keeps the artifact when the SHA-256 matches", async (t) => {
  const payload = Buffer.from("verified runtime bytes\n");
  const server = await artifactServer(payload);
  t.after(server.close);
  const destDir = await tempDest(t);
  const entry = { ...baseEntry, url: server.url, sha256: sha256(payload) };

  const [result] = await fetchEntries({ lock: lockWith(entry), destDir, ids: [entry.id] });

  assert.equal(result.sha256, sha256(payload));
  assert.equal(result.bytes, payload.length);
  assert.deepEqual(await readFile(join(destDir, entry.file)), payload);
  assert.deepEqual(await readdir(destDir), [entry.file]);
  assert.equal(server.requests.count, 1);
});

test("aborts and leaves no file when the SHA-256 does not match", async (t) => {
  const payload = Buffer.from("tampered runtime bytes\n");
  const server = await artifactServer(payload);
  t.after(server.close);
  const destDir = await tempDest(t);
  const entry = { ...baseEntry, url: server.url, sha256: sha256(Buffer.from("something else")) };

  await assert.rejects(fetchEntries({ lock: lockWith(entry), destDir, ids: [entry.id] }), (error) => {
    assert.equal(error.code, "RELEASE_HASH_MISMATCH");
    assert.match(error.message, /expected [0-9a-f]{64}, got [0-9a-f]{64}/u);
    return true;
  });
  assert.deepEqual(await readdir(destDir), []);
});

test("refuses an unknown entry id without downloading", async (t) => {
  const payload = Buffer.from("unused\n");
  const server = await artifactServer(payload);
  t.after(server.close);
  const destDir = await tempDest(t);
  const entry = { ...baseEntry, url: server.url, sha256: sha256(payload) };

  await assert.rejects(fetchEntries({ lock: lockWith(entry), destDir, ids: ["ghost"] }), (error) => {
    assert.equal(error.code, "RELEASE_UNKNOWN_ENTRY");
    assert.match(error.message, /ghost/u);
    return true;
  });
  assert.equal(server.requests.count, 0);
  assert.deepEqual(await readdir(destDir), []);
});

test("refuses an entry whose sha256 is null or unverified", async (t) => {
  const payload = Buffer.from("unverified\n");
  const server = await artifactServer(payload);
  t.after(server.close);
  const destDir = await tempDest(t);
  const entry = { ...baseEntry, url: server.url, sha256: null, todo: "TODO-verify" };

  await assert.rejects(fetchEntries({ lock: lockWith(entry), destDir, ids: [entry.id] }), (error) => {
    assert.equal(error.code, "RELEASE_MISSING_SHA256");
    assert.match(error.message, /TODO-verify/u);
    return true;
  });
  assert.equal(server.requests.count, 0);
  assert.deepEqual(await readdir(destDir), []);
});
