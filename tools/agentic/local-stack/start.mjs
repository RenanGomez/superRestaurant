import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { LocalPostgres, listMigrationNames } from '../../../apps/api/dist/operations/local-postgres.js';
import { provisionHttpFixtures } from '../../../apps/api/dist/operations/http-test-fixtures.js';
import { bootstrapHttpApp } from '../../../apps/api/dist/operations/http-test-app.js';
import { startStubAuth } from './stub-auth.mjs';
import { ensureTls } from './tls.mjs';

if (process.env.SR_TEST_DATABASE_URL !== undefined) throw new Error('External database configuration is forbidden for this stack');
const stateDir = resolve('.harness/state/tmp/local-stack');
const statePath = resolve(stateDir, 'stack.json');
const local = new LocalPostgres({ databasePrefix: 'superrestaurant_local_stack', marker: 'LOCAL_E2E_STACK_ONLY', authUsersExtraColumns: ', raw_user_meta_data jsonb' });
let auth, api, web, cleaning = false;
async function cleanup() {
  if (cleaning) return; cleaning = true;
  const errors = [];
  if (web && web.exitCode === null) {
    if (process.platform === 'win32') { const result = spawnSync('taskkill', ['/pid', String(web.pid), '/t', '/f'], { windowsHide: true }); if (result.status !== 0 && web.exitCode === null) errors.push('web process tree did not stop'); }
    else web.kill('SIGTERM');
  }
  try { if (api) await api.close(); } catch (e) { errors.push(String(e)); }
  try { if (auth) await auth.close(); } catch (e) { errors.push(String(e)); }
  try { const result = await local.stop(); console.log(`local.stop(): ${JSON.stringify(result)}`); if (result.failed || !result.stopped) errors.push('PostgreSQL cleanup failed'); } catch (e) { errors.push(String(e)); }
  try { rmSync(statePath, { force: true }); } catch (e) { errors.push(String(e)); }
  if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { cleanup().then(() => process.exit(process.exitCode ?? 0)); });
try {
  const tls = ensureTls();
  await local.start();
  await local.applyMigrations(listMigrationNames());
  await local.enableAppApiLogin();
  const fixtures = await provisionHttpFixtures(local.admin);
  const principals = new Map(Object.entries(fixtures.tokens).map(([name, token]) => [token, fixtures.actorIds[name]]));
  const credentials = ['manager', 'auditor'].map(name => ({ name, email: `http-flow-${name}@invalid.test`, password: 'local-stack-only' }));
  auth = await startStubAuth({ users: credentials.map(c => ({ ...c, id: fixtures.actorIds[c.name] })), port: Number(process.env.LOCAL_STACK_AUTH_PORT ?? 5443), principals });
  api = await bootstrapHttpApp(local.appApiUrl, principals, { port: 3000 });
  const env = { ...process.env, SUPABASE_URL: auth.url, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_local_stack_only', API_BASE_URL: 'http://127.0.0.1:3000', WEB_ORIGIN: 'http://localhost:8082', NODE_EXTRA_CA_CERTS: tls.caPemPath, NODE_ENV: 'development' };
  // Web: se lanza `next` directamente con el Node actual en lugar de `pnpm exec`.
  // En Windows el shim de pnpm no siempre resuelve `next` y el stack se quedaba esperando
  // una web que nunca arrancaba. `next` vive en apps/web/node_modules (dependencia del workspace).
  web = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', '8082'], { cwd: resolve('apps/web'), env, stdio: 'inherit', windowsHide: true });
  let spawnError; web.on('error', e => { spawnError = e; });
  const deadline = Date.now() + 180000; let ready = false;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    if (web.exitCode !== null) throw new Error(`web exited: ${web.exitCode}`);
    try { if ((await fetch('http://localhost:8082/login', { signal: AbortSignal.timeout(2000) })).status === 200) { ready = true; break; } } catch {}
    await delay(1000);
  }
  if (!ready) throw new Error('web readiness timeout');
  mkdirSync(stateDir, { recursive: true });
  const state = { authUrl: auth.url, apiBaseUrl: 'http://127.0.0.1:3000', webUrl: 'http://localhost:8082', runId: local.runId, adminUrl: local.adminUrl, tokens: fixtures.tokens, fixtures: { restaurantId: fixtures.restaurantA, branchId: fixtures.branchA, actorIds: fixtures.actorIds }, credentials, pids: { stack: process.pid, web: web.pid } };
  writeFileSync(statePath, JSON.stringify(state, null, 2), { mode: 0o600 });
  // Nunca imprimir tokens ni adminUrl: viven solo en stack.json (0600).
  console.log(JSON.stringify({ authUrl: state.authUrl, apiBaseUrl: state.apiBaseUrl, webUrl: state.webUrl, runId: state.runId, pids: state.pids }, null, 2));
  if (process.argv.includes('--keep')) {
    const result = spawnSync('powershell.exe', ['-NoProfile', '-File', '.harness/bin/open.ps1', '-Add', '-ProcId', String(process.pid), '-Port', '3000', '-What', 'local e2e stack', '-Keep', 'local visual pass'], { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(`open.ps1 failed: ${result.stderr}`);
    console.log('Stack registrado con --keep; Ctrl+C lo apaga.');
  }
  await new Promise((_, reject) => { web.once('exit', code => reject(new Error(`web exited: ${code}`))); });
} catch (error) { console.error(error); process.exitCode = 1; } finally { await cleanup(); }
