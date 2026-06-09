#!/usr/bin/env node

import * as dotenv from 'dotenv';
import { existsSync } from 'fs';
import * as path from 'path';

const envPath = path.join(process.cwd(), '.env');
if (existsSync(envPath)) {
  dotenv.config({ path: envPath });
}

if (!process.env.REDASH_URL) {
  console.error('Error: Missing required environment variable: REDASH_URL');
  process.exit(1);
}

const { startHttpServer } = await import('./httpServer.js');
const server = await startHttpServer();

const shutdown = () => {
  server.close(error => {
    if (error) {
      console.error(`Failed to stop Redash MCP HTTP server: ${error.message}`);
      process.exit(1);
    }
    process.exit(0);
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
