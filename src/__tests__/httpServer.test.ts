import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { startHttpServer } from '../httpServer.js';

function listeningPort(server: Server): number {
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Expected TCP server address');
  }
  return address.port;
}

describe('Streamable HTTP server', () => {
  let redashServer: Server;
  let mcpServer: Server;

  beforeAll(async () => {
    redashServer = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([
        { authorization: req.headers.authorization },
      ]));
    });
    redashServer.listen(0, '127.0.0.1');
    await once(redashServer, 'listening');
    process.env.REDASH_URL = `http://127.0.0.1:${listeningPort(redashServer)}`;

    mcpServer = await startHttpServer({ host: '127.0.0.1', port: 0 });
  });

  afterAll(async () => {
    await Promise.all([
      new Promise<void>((resolve, reject) => redashServer.close(error => error ? reject(error) : resolve())),
      new Promise<void>((resolve, reject) => mcpServer.close(error => error ? reject(error) : resolve())),
    ]);
  });

  async function callTool(apiKey?: string): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    return fetch(`http://127.0.0.1:${listeningPort(mcpServer)}/mcp`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'list_data_sources',
          arguments: {},
        },
      }),
    });
  }

  it('requires a bearer token', async () => {
    const response = await callTool();
    expect(response.status).toBe(401);
  });

  it('uses each caller bearer token as its Redash API key', async () => {
    const [firstResponse, secondResponse] = await Promise.all([
      callTool('first-key'),
      callTool('second-key'),
    ]);

    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(200);

    const [first, second] = await Promise.all([
      firstResponse.json() as Promise<any>,
      secondResponse.json() as Promise<any>,
    ]);

    expect(JSON.parse(first.result.content[0].text)).toEqual([
      { authorization: 'Key first-key' },
    ]);
    expect(JSON.parse(second.result.content[0].text)).toEqual([
      { authorization: 'Key second-key' },
    ]);
  });
});
