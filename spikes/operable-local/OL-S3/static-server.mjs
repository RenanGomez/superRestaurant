import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";

const root = resolve(process.argv[2] ?? process.cwd());
const port = Number(process.argv[3] ?? process.env.PORT ?? 4174);
const host = process.env.HOST ?? "127.0.0.1";
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
  const candidate = resolve(root, `.${urlPath === "/" ? "/index.html" : urlPath}`);
  const inside = candidate === root || candidate.startsWith(root + "\\") || candidate.startsWith(root + "/");
  const target = inside && existsSync(candidate) && statSync(candidate).isFile()
    ? candidate
    : join(root, "index.html");
  res.writeHead(200, { "Content-Type": MIME[extname(target)] ?? "application/octet-stream" });
  res.end(readFileSync(target));
}).listen(port, host, () => console.log(`static-server listening http://${host}:${port} -> ${root}`));
