import "reflect-metadata";

import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";

import { configureApiApp } from "./app-setup.js";
import { AppModule } from "./app.module.js";
import { readApiConfig } from "./config.js";

async function bootstrap(): Promise<void> {
  const config = readApiConfig(process.env);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  configureApiApp(app);
  // hosted today trusts no hops (0 behaves like Express's default `false`); local
  // and selfhost sit behind one reverse proxy that terminates the tunnel.
  app.set("trust proxy", config.trustProxyHops);
  if (config.corsOrigins !== undefined && config.corsOrigins.length > 0) {
    app.enableCors({
      allowedHeaders: ["Authorization", "Content-Type", "X-Correlation-Id"],
      credentials: false,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      origin: [...config.corsOrigins],
    });
  }
  await app.listen(config.port);
}

await bootstrap();
