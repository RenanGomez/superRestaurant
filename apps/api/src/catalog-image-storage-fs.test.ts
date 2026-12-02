import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { CatalogImageStorageUnavailableError } from "./catalog-image-storage.js";
import {
  CatalogImageFileStoragePathError,
  CatalogImageFileStorageTypeError,
  createFsCatalogImageStorage,
} from "./catalog-image-storage-fs.js";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const RESTAURANT = "3f0f0c1e-8a7d-4f21-9b9d-6f6a1c2b3d4e";
const IMAGE = `${RESTAURANT}/products/5a6b7c8d-1e2f-4a3b-8c9d-0e1f2a3b4c5d/abc123.jpg`;

async function withDataDir(run: (dataDir: string) => Promise<void>): Promise<void> {
  const dataDir = await mkdtemp(join(tmpdir(), "sr-catalog-images-"));
  try {
    await run(dataDir);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
}

test("put writes under storage/catalog-images/<restaurantId> and get returns the same bytes", async () => {
  await withDataDir(async (dataDir) => {
    const storage = createFsCatalogImageStorage({ rootDir: dataDir });
    assert.equal(await storage.put(IMAGE, JPEG, "image/jpeg"), "created");
    assert.deepEqual(
      await readFile(join(dataDir, "storage", "catalog-images", IMAGE)),
      Buffer.from(JPEG),
    );
    assert.deepEqual(await storage.get(IMAGE), JPEG);
  });
});

test("a replayed put never overwrites and leaves no temporary file behind", async () => {
  await withDataDir(async (dataDir) => {
    const storage = createFsCatalogImageStorage({ rootDir: dataDir });
    assert.equal(await storage.put(IMAGE, JPEG, "image/jpeg"), "created");
    assert.equal(await storage.put(IMAGE, PNG, "image/jpeg"), "exists");
    assert.deepEqual(await storage.get(IMAGE), JPEG);

    const targetDirectory = join(dataDir, "storage", "catalog-images", RESTAURANT, "products", "5a6b7c8d-1e2f-4a3b-8c9d-0e1f2a3b4c5d");
    assert.deepEqual(await readdir(targetDirectory), ["abc123.jpg"]);
  });
});

test("concurrent puts of the same path produce one created and one exists and one intact file", async () => {
  await withDataDir(async (dataDir) => {
    const storage = createFsCatalogImageStorage({ rootDir: dataDir });
    const results = await Promise.all([
      storage.put(IMAGE, JPEG, "image/jpeg"),
      storage.put(IMAGE, PNG, "image/jpeg"),
    ]);
    assert.deepEqual(results.sort(), ["created", "exists"]);
    const stored = await storage.get(IMAGE);
    assert.ok(
      Buffer.from(stored ?? new Uint8Array()).equals(Buffer.from(JPEG))
      || Buffer.from(stored ?? new Uint8Array()).equals(Buffer.from(PNG)),
    );
  });
});

test("get reports a missing object as undefined without creating directories", async () => {
  await withDataDir(async (dataDir) => {
    const storage = createFsCatalogImageStorage({ rootDir: dataDir });
    assert.equal(await storage.get(IMAGE), undefined);
    assert.deepEqual(await readdir(dataDir), []);

    assert.equal(await storage.put(IMAGE, JPEG, "image/jpeg"), "created");
    assert.deepEqual(await storage.get(IMAGE), JPEG);
  });
});

test("base initialization errors are translated without leaking absolute paths and recover once fixed", async () => {
  await withDataDir(async (dataDir) => {
    const blockingStoragePath = join(dataDir, "storage");
    await writeFile(blockingStoragePath, "not-a-directory");

    const storage = createFsCatalogImageStorage({ rootDir: dataDir });
    await assert.rejects(
      storage.put(IMAGE, JPEG, "image/jpeg"),
      (error: unknown) => {
        assert.ok(error instanceof CatalogImageStorageUnavailableError);
        assert.equal(error.message.includes(dataDir), false);
        return true;
      },
    );

    await rm(blockingStoragePath, { force: true });
    assert.equal(await storage.put(IMAGE, JPEG, "image/jpeg"), "created");
    assert.deepEqual(await storage.get(IMAGE), JPEG);
  });
});

test("get translates base errors without leaking absolute paths and does not cache the failure", async () => {
  await withDataDir(async (dataDir) => {
    const storageDir = join(dataDir, "storage");
    const blockingBasePath = join(storageDir, "catalog-images");
    await mkdir(storageDir, { recursive: true });
    await writeFile(blockingBasePath, "not-a-directory");

    const storage = createFsCatalogImageStorage({ rootDir: dataDir });
    await assert.rejects(
      storage.get(IMAGE),
      (error: unknown) => {
        assert.ok(error instanceof CatalogImageStorageUnavailableError);
        assert.equal(error.message.includes(dataDir), false);
        return true;
      },
    );
    await assert.rejects(
      storage.put(IMAGE, JPEG, "image/jpeg"),
      (error: unknown) => {
        assert.ok(error instanceof CatalogImageStorageUnavailableError);
        assert.equal(error.message.includes(dataDir), false);
        return true;
      },
    );

    await rm(blockingBasePath, { force: true });
    assert.equal(await storage.get(IMAGE), undefined);
    assert.equal(await storage.put(IMAGE, JPEG, "image/jpeg"), "created");
    assert.deepEqual(await storage.get(IMAGE), JPEG);
  });
});

test("rejects traversal, absolute paths, backslashes and malformed segments", async () => {
  await withDataDir(async (dataDir) => {
    const storage = createFsCatalogImageStorage({ rootDir: dataDir });
    const rejected = [
      "../outside.jpg",
      `${RESTAURANT}/../../outside.jpg`,
      `${RESTAURANT}/products/../../../outside.jpg`,
      "/etc/passwd.jpg",
      "C:/images/x.jpg",
      "C:images.jpg",
      `${RESTAURANT}\\products\\x.jpg`,
      `${RESTAURANT}//products/x.jpg`,
      `${RESTAURANT}/./x.jpg`,
      `${RESTAURANT}/products/.hidden.jpg`,
      `${RESTAURANT}/products/.jpg`,
      `${RESTAURANT}/products/jpg`,
      `${RESTAURANT}/products/png`,
      `${RESTAURANT}/products/webp`,
      `${RESTAURANT}/products/x.jpg/`,
      `${RESTAURANT}/products`,
      "onlyone.jpg",
      `${RESTAURANT}/products/con.jpg`,
      `${RESTAURANT}/products/x.gif`,
      `${RESTAURANT}/products/x.jpg\0.png`,
    ];
    for (const path of rejected) {
      await assert.rejects(storage.put(path, JPEG, "image/jpeg"), CatalogImageFileStoragePathError, path);
      await assert.rejects(storage.get(path), CatalogImageFileStoragePathError, path);
    }
    assert.deepEqual(await readdir(dataDir), []);
  });
});

test("rejects content types outside the three allowed image types and mismatched extensions", async () => {
  await withDataDir(async (dataDir) => {
    const storage = createFsCatalogImageStorage({ rootDir: dataDir });
    for (const contentType of ["image/gif", "text/plain", "application/octet-stream", ""]) {
      await assert.rejects(storage.put(IMAGE, JPEG, contentType), CatalogImageFileStorageTypeError, contentType);
    }
    await assert.rejects(
      storage.put(`${RESTAURANT}/products/x.png`, JPEG, "image/jpeg"),
      CatalogImageFileStorageTypeError,
    );
    assert.deepEqual(await readdir(dataDir), []);
  });
});

test("a symlink in the path cannot escape the catalog-images directory", async (t) => {
  await withDataDir(async (dataDir) => {
    const outside = await mkdtemp(join(tmpdir(), "sr-catalog-images-outside-"));
    try {
      const base = join(dataDir, "storage", "catalog-images");
      await mkdir(base, { recursive: true });
      const linkPath = join(base, RESTAURANT);
      try {
        await symlink(outside, linkPath, process.platform === "win32" ? "junction" : "dir");
      } catch (error: unknown) {
        if (errorCode(error) === "EPERM" || errorCode(error) === "EACCES" || errorCode(error) === "ENOSYS") {
          t.skip("symlinks are not permitted for this user");
          return;
        }
        throw error;
      }
      const storage = createFsCatalogImageStorage({ rootDir: dataDir });
      await assert.rejects(
        storage.put(IMAGE, JPEG, "image/jpeg"),
        CatalogImageFileStoragePathError,
      );
      await assert.rejects(storage.get(IMAGE), CatalogImageFileStoragePathError);
      assert.deepEqual(await readdir(outside), []);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

test("a symlinked file is refused on read", async (t) => {
  await withDataDir(async (dataDir) => {
    const outside = await mkdtemp(join(tmpdir(), "sr-catalog-images-outside-"));
    try {
      const outsideFile = join(outside, "secret.jpg");
      await writeFile(outsideFile, JPEG);
      const directory = join(
        dataDir,
        "storage",
        "catalog-images",
        RESTAURANT,
        "products",
        "5a6b7c8d-1e2f-4a3b-8c9d-0e1f2a3b4c5d",
      );
      await mkdir(directory, { recursive: true });
      const outsideLinkPath = join(directory, "abc123.jpg");
      try {
        await symlink(outsideFile, outsideLinkPath, "file");
      } catch (error: unknown) {
        if (errorCode(error) === "EPERM" || errorCode(error) === "EACCES" || errorCode(error) === "ENOSYS") {
          t.skip("symlinks are not permitted for this user");
          return;
        }
        throw error;
      }

      const storage = createFsCatalogImageStorage({ rootDir: dataDir });
      await assert.rejects(storage.get(IMAGE), CatalogImageFileStoragePathError);
      await assert.rejects(storage.put(IMAGE, PNG, "image/jpeg"), CatalogImageFileStoragePathError);

      const insideTarget = `${RESTAURANT}/products/5a6b7c8d-1e2f-4a3b-8c9d-0e1f2a3b4c5d/real.jpg`;
      const insideLinkImage = `${RESTAURANT}/products/5a6b7c8d-1e2f-4a3b-8c9d-0e1f2a3b4c5d/alias.jpg`;
      assert.equal(await storage.put(insideTarget, JPEG, "image/jpeg"), "created");
      await symlink(join(directory, "real.jpg"), join(directory, "alias.jpg"), "file");
      await assert.rejects(storage.get(insideLinkImage), CatalogImageFileStoragePathError);
      await assert.rejects(storage.put(insideLinkImage, PNG, "image/jpeg"), CatalogImageFileStoragePathError);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

test("refuses to build a storage for an empty root directory", () => {
  assert.throws(() => createFsCatalogImageStorage({ rootDir: "" }), CatalogImageFileStoragePathError);
});

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code)
    : undefined;
}
