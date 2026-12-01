import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdirSync, lstatSync } from "node:fs";
import { join } from "node:path";

const outRoot = process.argv[2] ?? "C:\\tmp\\ol-s3";
const node = process.execPath;
const secret = randomBytes(32).toString("hex");
const pubKey = "sb_publishable_" + randomBytes(16).toString("hex");

function realSizeMB(dir) {
  let bytes = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const entry of readdirSync(cur)) {
      const full = join(cur, entry);
      const st = lstatSync(full);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) stack.push(full);
      else bytes += st.size;
    }
  }
  return Math.round((bytes / (1024 * 1024)) * 100) / 100;
}

async function bootAndProbe(name, cwd, args, env, url) {
  const start = performance.now();
  const child = spawn(node, args, {
    cwd,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_PATH: "", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "", err = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { err += d; });

  let status = 0;
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`${name} exited (${child.exitCode}):\nSTDOUT: ${out.slice(-800)}\nSTDERR: ${err.slice(-800)}`);
    }
    try {
      const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(1500) });
      status = res.status;
      await res.arrayBuffer();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const ms = Math.round(performance.now() - start);
  return { name, child, status, ms, out, err };
}

const children = [];
try {
  const apiDir = join(outRoot, "api");
  const webDir = join(outRoot, "web");
  const kdsDir = join(outRoot, "kds");

  const api = await bootAndProbe("api", apiDir, [join(apiDir, "dist", "main.js")], {
    NODE_ENV: "test",
    PORT: "3001",
    SUPABASE_URL: "https://localhost:8444/",
    SUPABASE_PUBLISHABLE_KEY: pubKey,
    SR_TEST_DATABASE_URL: "postgresql://test:test@127.0.0.1:54322/postgres",
    SYNC_CURSOR_SECRET: secret,
  }, "http://127.0.0.1:3001/health");
  children.push(api.child);

  const web = await bootAndProbe("web", webDir, [join(webDir, "apps", "web", "server.js")], {
    NODE_ENV: "production",
    HOSTNAME: "127.0.0.1",
    PORT: "3000",
    SUPABASE_URL: "https://localhost:8444/",
    SUPABASE_PUBLISHABLE_KEY: pubKey,
    API_BASE_URL: "https://localhost:8444/",
    WEB_ORIGIN: "http://127.0.0.1:3000/",
  }, "http://127.0.0.1:3000/login");
  children.push(web.child);

  const kds = await bootAndProbe("kds", outRoot, [join(outRoot, "kds-server.mjs"), kdsDir, "4174"], {
    HOST: "127.0.0.1",
    PORT: "4174",
  }, "http://127.0.0.1:4174/");
  children.push(kds.child);

  for (const r of [api, web, kds]) {
    if (r.status === 0) {
      throw new Error(`${r.name} timed out\nSTDOUT: ${r.out.slice(-800)}\nSTDERR: ${r.err.slice(-800)}`);
    }
  }

  const apiMB = realSizeMB(apiDir);
  const webMB = realSizeMB(webDir);
  const kdsMB = realSizeMB(kdsDir);
  console.log(`OK api ${api.status} ${api.ms} ${apiMB}`);
  console.log(`OK web ${web.status} ${web.ms} ${webMB}`);
  console.log(`OK kds ${kds.status} ${kds.ms} ${kdsMB}`);
} finally {
  for (const c of children) {
    if (c && c.exitCode === null) {
      try { c.kill("SIGKILL"); } catch {}
    }
  }
}
