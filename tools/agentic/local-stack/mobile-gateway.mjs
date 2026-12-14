#!/usr/bin/env node
// Gateway HTTP para probar el APK en un teléfono a través de un túnel.
// Une Auth (stub HTTPS local) y API (HTTP local) en un solo origen, que cloudflared
// publica con TLS válido. Solo para el stack local desechable: no usar en producción.
import http from "node:http";
import https from "node:https";

const port = Number(process.env.MOBILE_GATEWAY_PORT ?? 8444);
const authOrigin = new URL(process.env.MOBILE_AUTH_ORIGIN ?? "https://127.0.0.1:5443");
const apiOrigin = new URL(process.env.MOBILE_API_ORIGIN ?? "http://127.0.0.1:3000");

function proxy(req, res) {
  const target = req.url?.startsWith("/auth/v1/") ? authOrigin : apiOrigin;
  const started = Date.now();
  res.on("finish", () => {
    console.log(`[gateway] ${req.method} ${req.url} -> ${target.origin} ${res.statusCode} ${Date.now() - started}ms`);
  });
  const isHttps = target.protocol === "https:";
  const client = isHttps ? https : http;
  const upstream = client.request(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (isHttps ? 443 : 80),
      method: req.method,
      path: req.url,
      headers: { ...req.headers, host: target.host },
      rejectUnauthorized: false,
    },
    (response) => {
      res.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(res);
    },
  );
  upstream.on("error", (error) => {
    console.error(`[gateway] ${req.method} ${req.url}: ${error.message}`);
    if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "upstream_unavailable" }));
  });
  req.pipe(upstream);
}

const server = http.createServer(proxy);
server.listen(port, "0.0.0.0", () => {
  console.log(`[gateway] http://0.0.0.0:${port} -> auth ${authOrigin.origin} · api ${apiOrigin.origin}`);
});
