import { constants as fsConstants } from "node:fs";
import { copyFile, link, lstat, mkdir, open, readFile, realpath, stat, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import {
  CatalogImageStorageUnavailableError,
  type CatalogImagePutResult,
  type CatalogImageStoragePort,
} from "./catalog-image-storage.js";

/** Images live under `<dataDir>/storage/catalog-images/<restaurantId>/…` in local deployments. */
export const CATALOG_IMAGES_SUBDIRECTORY = join("storage", "catalog-images");

export interface FsCatalogImageStorageOptions {
  /** Root data directory of the installation; catalog images are nested under it. */
  readonly rootDir: string;
}

export class CatalogImageFileStoragePathError extends Error {
  public constructor() {
    super("CATALOG_IMAGE_STORAGE_PATH_REJECTED");
    this.name = "CatalogImageFileStoragePathError";
  }
}

export class CatalogImageFileStorageTypeError extends Error {
  public constructor() {
    super("CATALOG_IMAGE_STORAGE_TYPE_REJECTED");
    this.name = "CatalogImageFileStorageTypeError";
  }
}

const EXTENSION_BY_CONTENT_TYPE: Readonly<Record<string, string>> = Object.freeze({
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
});
const ALLOWED_EXTENSIONS: ReadonlySet<string> = new Set(Object.values(EXTENSION_BY_CONTENT_TYPE));
const MAX_PATH_LENGTH = 512;
const MAX_SEGMENT_LENGTH = 96;
/** Windows device names are not files even when they carry an extension. */
const RESERVED_BASENAMES: ReadonlySet<string> = new Set([
  "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$",
  "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
  "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
]);
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

/**
 * Disk-backed `CatalogImageStoragePort` for a single-install deployment. It enforces the same
 * object contract as the Supabase adapter — relative POSIX path, one of the three allowed image
 * types, deterministic file name — and adds the guarantees Storage gave for free: no traversal
 * outside the bucket, no symlink escape, no overwriting an existing object.
 */
export function createFsCatalogImageStorage(options: FsCatalogImageStorageOptions): CatalogImageStoragePort {
  if (typeof options?.rootDir !== "string" || options.rootDir.trim().length === 0) {
    throw new CatalogImageFileStoragePathError();
  }
  return new FsCatalogImageStorage(resolve(options.rootDir, CATALOG_IMAGES_SUBDIRECTORY));
}

class FsCatalogImageStorage implements CatalogImageStoragePort {
  private basePromise: Promise<string> | undefined;

  public constructor(private readonly baseDirectory: string) {}

  public async get(path: string): Promise<Uint8Array | undefined> {
    const segments = parseImagePath(path);
    const finalSegment = segments.at(-1);
    if (finalSegment === undefined) throw new CatalogImageFileStoragePathError();

    let base: string | undefined;
    try {
      base = await this.base(false);
    } catch (error: unknown) {
      throw translate(error);
    }
    if (base === undefined) return undefined;

    let directory: string | undefined;
    try {
      directory = await resolveDirectoryChain(base, segments.slice(0, -1), false);
    } catch (error: unknown) {
      throw translate(error);
    }
    if (directory === undefined) return undefined;

    const filePath = join(directory, finalSegment);
    let stats;
    try {
      stats = await lstat(filePath);
    } catch (error: unknown) {
      if (isErrno(error, "ENOENT")) return undefined;
      throw translate(error);
    }
    if (stats.isSymbolicLink() || !stats.isFile()) throw new CatalogImageFileStoragePathError();

    try {
      const real = await realpath(filePath);
      if (!isInside(base, real)) throw new CatalogImageFileStoragePathError();
      return new Uint8Array(await readFile(real));
    } catch (error: unknown) {
      throw translate(error);
    }
  }

  public async put(path: string, bytes: Uint8Array, contentType: string): Promise<CatalogImagePutResult> {
    const segments = parseImagePath(path);
    assertAllowedContentType(segments.at(-1), contentType);
    if (!(bytes instanceof Uint8Array)) throw new CatalogImageFileStorageTypeError();

    let base: string;
    try {
      base = await this.base(true);
    } catch (error: unknown) {
      throw translate(error);
    }

    let directory: string | undefined;
    try {
      directory = await resolveDirectoryChain(base, segments.slice(0, -1), true);
    } catch (error: unknown) {
      throw translate(error);
    }
    if (directory === undefined) throw new CatalogImageStorageUnavailableError();

    const finalSegment = segments.at(-1) as string;
    const filePath = join(directory, finalSegment);
    try {
      const stats = await lstat(filePath);
      if (stats.isSymbolicLink() || !stats.isFile()) throw new CatalogImageFileStoragePathError();
      return "exists";
    } catch (error: unknown) {
      if (!isErrno(error, "ENOENT")) throw translate(error);
    }

    const temporaryPath = join(directory, `${randomUUID()}.tmp`);
    try {
      const handle = await open(temporaryPath, "wx");
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch (error: unknown) {
      await unlinkQuietly(temporaryPath);
      throw translate(error);
    }

    try {
      return await publishExclusive(temporaryPath, filePath);
    } catch (error: unknown) {
      throw translate(error);
    } finally {
      await unlinkQuietly(temporaryPath);
    }
  }

  private async base(create: true): Promise<string>;
  private async base(create: false): Promise<string | undefined>;
  private async base(create: boolean): Promise<string | undefined> {
    if (this.basePromise !== undefined) {
      return await this.basePromise;
    }
    if (!create) {
      try {
        const resolved = await realpath(this.baseDirectory);
        const stats = await stat(resolved);
        if (!stats.isDirectory()) throw new CatalogImageStorageUnavailableError();
        this.basePromise = Promise.resolve(resolved);
        return resolved;
      } catch (error: unknown) {
        if (isErrno(error, "ENOENT")) return undefined;
        throw error;
      }
    }
    const pending = (async () => {
      await mkdir(this.baseDirectory, { recursive: true });
      const resolved = await realpath(this.baseDirectory);
      const stats = await stat(resolved);
      if (!stats.isDirectory()) throw new CatalogImageStorageUnavailableError();
      return resolved;
    })();
    this.basePromise = pending;
    try {
      return await pending;
    } catch (error: unknown) {
      if (this.basePromise === pending) {
        this.basePromise = undefined;
      }
      throw error;
    }
  }
}

/** Publishes a finished temporary file without ever replacing an existing object. */
async function publishExclusive(temporaryPath: string, filePath: string): Promise<CatalogImagePutResult> {
  try {
    await link(temporaryPath, filePath);
    return "created";
  } catch (error: unknown) {
    if (isErrno(error, "EEXIST")) return "exists";
    if (!isErrno(error, "EPERM") && !isErrno(error, "ENOSYS") && !isErrno(error, "EXDEV") && !isErrno(error, "ENOTSUP")) {
      throw error;
    }
  }
  try {
    await copyFile(temporaryPath, filePath, fsConstants.COPYFILE_EXCL);
    return "created";
  } catch (error: unknown) {
    if (isErrno(error, "EEXIST")) return "exists";
    throw error;
  }
}

/**
 * Walks the directory chain one segment at a time so a symlink placed at any level is detected
 * instead of followed. `create=false` (reads) never writes to disk.
 */
async function resolveDirectoryChain(
  base: string,
  segments: readonly string[],
  create: boolean,
): Promise<string | undefined> {
  let current = base;
  for (const segment of segments) {
    const next = join(current, segment);
    let stats;
    try {
      stats = await lstat(next);
    } catch (error: unknown) {
      if (!isErrno(error, "ENOENT")) throw error;
      if (!create) return undefined;
      try {
        await mkdir(next);
      } catch (mkdirError: unknown) {
        if (!isErrno(mkdirError, "EEXIST")) throw mkdirError;
      }
      try {
        stats = await lstat(next);
      } catch (retryError: unknown) {
        if (isErrno(retryError, "ENOENT")) return undefined;
        throw retryError;
      }
    }
    if (stats.isSymbolicLink() || !stats.isDirectory()) throw new CatalogImageFileStoragePathError();
    const real = await realpath(next);
    if (!isInside(base, real)) throw new CatalogImageFileStoragePathError();
    current = real;
  }
  return current;
}

function parseImagePath(path: string): readonly string[] {
  if (typeof path !== "string" || path.length === 0 || path.length > MAX_PATH_LENGTH) {
    throw new CatalogImageFileStoragePathError();
  }
  if (path.includes("\0") || path.includes("\\") || path.startsWith("/") || isAbsolute(path)) {
    throw new CatalogImageFileStoragePathError();
  }
  const segments = path.split("/");
  if (segments.length < 2) throw new CatalogImageFileStoragePathError();
  for (const segment of segments) {
    if (segment.length === 0 || segment.length > MAX_SEGMENT_LENGTH) throw new CatalogImageFileStoragePathError();
    if (segment.startsWith(".") || segment.endsWith(".")) throw new CatalogImageFileStoragePathError();
    if (!SAFE_SEGMENT.test(segment)) throw new CatalogImageFileStoragePathError();
    if (RESERVED_BASENAMES.has(segment.split(".", 1)[0]?.toUpperCase() ?? "")) {
      throw new CatalogImageFileStoragePathError();
    }
  }
  const finalSegment = segments.at(-1);
  if (finalSegment === undefined) throw new CatalogImageFileStoragePathError();
  const dotIndex = finalSegment.lastIndexOf(".");
  if (dotIndex <= 0) throw new CatalogImageFileStoragePathError();
  const extension = finalSegment.slice(dotIndex + 1).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) throw new CatalogImageFileStoragePathError();
  return segments;
}

function assertAllowedContentType(finalSegment: string | undefined, contentType: string): void {
  const expectedExtension = EXTENSION_BY_CONTENT_TYPE[contentType];
  if (expectedExtension === undefined || finalSegment === undefined) throw new CatalogImageFileStorageTypeError();
  if (finalSegment.toLowerCase().endsWith(`.${expectedExtension}`) === false) {
    throw new CatalogImageFileStorageTypeError();
  }
}

/** Compares canonical paths; `relative` avoids prefix tricks such as `/data-evil` for `/data`. */
function isInside(base: string, candidate: string): boolean {
  const relation = relative(base, candidate);
  return relation !== "" && relation !== ".." && !relation.startsWith(`..${sep}`) && !isAbsolute(relation);
}

function isErrno(error: unknown, code: string): boolean {
  return typeof error === "object"
    && error !== null
    && "code" in error
    && (error as { code?: unknown }).code === code;
}

function translate(error: unknown): Error {
  if (error instanceof CatalogImageFileStoragePathError || error instanceof CatalogImageFileStorageTypeError) {
    return error;
  }
  return new CatalogImageStorageUnavailableError();
}

async function unlinkQuietly(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch {
    // The temporary file may already have been published or removed; nothing to clean up.
  }
}
