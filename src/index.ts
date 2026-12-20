#!/usr/bin/env node
import { logger } from "./security/logger.js";
import { startServer } from "./server.js";

async function boot(): Promise<void> {
  await startServer();
}

boot().catch((cause: unknown) => {
  const detail = cause instanceof Error ? cause.message : String(cause);
  logger.error("Startup failed", { detail });
  process.exitCode = 1;
});