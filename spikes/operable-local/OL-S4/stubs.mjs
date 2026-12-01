import http from "node:http";

const servers = [];

function startServer(name, port, handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      servers.push(server);
      resolve({ name, port });
    });
  });
}

await Promise.all([
  startServer("web", 3000, (_req, res) => {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end("web ok");
  }),
  startServer("auth", 9999, (req, res) => {
    if (req.url === "/health" || req.url?.startsWith("/health?")) {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end("auth ok");
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end(`auth not found: ${req.url}`);
  }),
  startServer("api", 3001, (req, res) => {
    const payload = {
      service: "api",
      method: req.method,
      url: req.url,
      remoteAddress: req.socket.remoteAddress,
      cfConnectingIp: req.headers["cf-connecting-ip"] ?? null,
      xForwardedFor: req.headers["x-forwarded-for"] ?? null,
      headers: req.headers,
    };
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(payload));
  }),
  startServer("kds", 3002, (_req, res) => {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end("kds ok");
  }),
]);

console.log("STUBS_READY 3000,9999,3001,3002");

function shutdown() {
  for (const s of servers) {
    s.close();
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
