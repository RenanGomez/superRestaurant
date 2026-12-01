import https from 'node:https';
import { readFileSync } from 'node:fs';
import { ensureTls } from './tls.mjs';
import { startStubAuth } from './stub-auth.mjs';
const server = await startStubAuth({ users: [{ id: 'fixture', email: 'fixture@invalid.test', password: 'local' }] });
const ca = readFileSync(ensureTls().caPemPath);
function request(path, method, body, token) { return new Promise((resolve, reject) => { const req = https.request(server.url + path, { method, ca, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) } }, res => { let data = ''; res.on('data', c => data += c); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) })); }); req.on('error', reject); req.end(body && JSON.stringify(body)); }); }
try {
  const login = await request('/auth/v1/token?grant_type=password', 'POST', { email: 'fixture@invalid.test', password: 'local' });
  if (login.status !== 200 || !login.body.access_token) throw new Error('login failed');
  const user = await request('/auth/v1/user', 'GET', null, login.body.access_token);
  if (user.status !== 200 || user.body.id !== 'fixture') throw new Error('user failed');
  console.log('stub_auth_smoke ok');
} finally { await server.close(); }
