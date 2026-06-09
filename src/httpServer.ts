import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createRedashMcpServer } from './index.js';
import { logger } from './logger.js';
import { runWithRedashApiKey } from './redashClient.js';

export interface RedashHttpServerOptions {
  host?: string;
  port?: number;
}

export function extractBearerToken(authorization: string | undefined): string | undefined {
  const match = authorization?.match(/^Bearer[ \t]+(.+)$/i);
  const token = match?.[1].trim();
  return token || undefined;
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function sendMcpError(res: ServerResponse, statusCode: number, message: string): void {
  sendJson(res, statusCode, {
    jsonrpc: '2.0',
    error: {
      code: -32000,
      message,
    },
    id: null,
  });
}

export async function handleRedashMcpHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const url = new URL(req.url || '/', 'http://localhost');

  if (url.pathname === '/healthz') {
    sendJson(res, 200, { status: 'ok' });
    return;
  }

  if (url.pathname !== '/mcp') {
    sendMcpError(res, 404, 'Not found');
    return;
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendMcpError(res, 405, 'Method not allowed');
    return;
  }

  const apiKey = extractBearerToken(req.headers.authorization);
  if (!apiKey) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    sendMcpError(res, 401, 'Missing or invalid bearer token');
    return;
  }

  await runWithRedashApiKey(apiKey, async () => {
    const server = createRedashMcpServer();
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
      sessionIdGenerator: undefined,
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (error) {
      logger.error(`Failed to handle Streamable HTTP request: ${error instanceof Error ? error.message : String(error)}`);
      if (!res.headersSent) {
        sendMcpError(res, 500, 'Internal server error');
      }
    } finally {
      await server.close();
    }
  });
}

export async function startHttpServer(options: RedashHttpServerOptions = {}): Promise<Server> {
  const host = options.host || process.env.REDASH_MCP_HTTP_HOST || '127.0.0.1';
  const port = options.port ?? Number.parseInt(process.env.REDASH_MCP_HTTP_PORT || '3000', 10);

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid REDASH_MCP_HTTP_PORT: ${process.env.REDASH_MCP_HTTP_PORT}`);
  }

  const httpServer = createHttpServer((req, res) => {
    void handleRedashMcpHttpRequest(req, res).catch(error => {
      logger.error(`Unhandled Streamable HTTP error: ${error instanceof Error ? error.message : String(error)}`);
      if (!res.headersSent) {
        sendMcpError(res, 500, 'Internal server error');
      } else {
        res.destroy();
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, host, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  const address = httpServer.address();
  const listeningPort = typeof address === 'object' && address ? address.port : port;
  logger.info(`Redash MCP Streamable HTTP server listening on http://${host}:${listeningPort}/mcp`);
  return httpServer;
}
