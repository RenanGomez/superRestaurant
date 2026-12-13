import https from 'node:https';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { ensureTls } from './tls.mjs';

export async function startStubAuth({ users, port = 0, principals }) {
  const tls = ensureTls(), access = new Map(), refresh = new Map();
  const token = () => randomBytes(32).toString('base64url');
  const issue = (entry) => {
    const accessToken = token(), refreshToken = token(), now = Math.floor(Date.now() / 1000);
    access.set(accessToken, entry); refresh.set(refreshToken, entry);
    principals?.set(accessToken, entry.id);
    const date = new Date().toISOString();
    const user = { id: entry.id, aud: 'authenticated', role: 'authenticated', email: entry.email, email_confirmed_at: date, phone: '', app_metadata: {}, user_metadata: {}, created_at: date, updated_at: date };
    return { access_token: accessToken, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: refreshToken, user };
  };
  const server = https.createServer({ pfx: readFileSync(tls.pfxPath), passphrase: tls.passphrase }, async (req, res) => {
    const send = (status, body) => { res.writeHead(status, body === undefined ? {} : { 'content-type': 'application/json' }); res.end(body === undefined ? undefined : JSON.stringify(body)); };
    // El KDS corre en otro origen (Vite :4174) y habla con este Auth desde el navegador.
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
    res.setHeader('access-control-allow-headers', req.headers['access-control-request-headers'] || 'authorization, apikey, content-type, x-client-info');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    try {
      const url = new URL(req.url, 'https://127.0.0.1');
      // Las fotos del menú viven en el bucket público del Supabase hospedado; el stack local no
      // tiene Storage, así que devuelve un PNG fijo para que la UI renderice `imagePath` real.
      if (req.method === 'GET' && url.pathname.startsWith('/storage/v1/object/public/catalog-images/')) {
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store', 'content-length': String(png.length) });
        return res.end(png);
      }
      if (req.method === 'GET' && url.pathname === '/auth/v1/health') return send(200, {});
      if (req.method === 'POST' && url.pathname === '/auth/v1/logout') return send(204);
      if (req.method === 'GET' && url.pathname === '/auth/v1/user') {
        const entry = access.get((req.headers.authorization ?? '').replace(/^Bearer /i, ''));
        if (!entry) return send(401, { error: 'unauthorized' });
        const date = new Date().toISOString();
        return send(200, { id: entry.id, aud: 'authenticated', role: 'authenticated', email: entry.email, email_confirmed_at: date, phone: '', app_metadata: {}, user_metadata: {}, created_at: date, updated_at: date });
      }
      if (req.method === 'POST' && url.pathname === '/auth/v1/token') {
        let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 16384) throw new Error('body too large'); }
        const body = JSON.parse(raw), grant = url.searchParams.get('grant_type');
        const entry = grant === 'password' && typeof body.password === 'string' && body.password.length ? users.find(u => u.email === body.email) : grant === 'refresh_token' ? refresh.get(body.refresh_token) : undefined;
        if (!entry) return send(400, { error: 'invalid_grant', error_description: 'Invalid credentials' });
        return send(200, issue(entry));
      }
      return send(404, { error: 'not_found' });
    } catch { return send(400, { error: 'invalid_request' }); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', ok); });
  return { url: `https://127.0.0.1:${server.address().port}`, close: () => new Promise((ok, fail) => server.close(e => e ? fail(e) : ok())) };
}
