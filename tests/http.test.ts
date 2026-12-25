import { request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);

import { createHttpApp, type HttpConfig, type McpHttpApp, resolveHttpConfig } from '../src/http';

describe('resolveHttpConfig', () => {
    it('defaults to loopback, port 3000, 30 min idle timeout, no key', () => {
        expect(resolveHttpConfig({}).config).toEqual({
            host: '127.0.0.1',
            port: 3000,
            apiKey: undefined,
            allowedHosts: [],
            idleTimeoutMs: 1_800_000,
        });
    });

    it('reads every variable and trims values', () => {
        const { config } = resolveHttpConfig({
            MCP_HTTP_HOST: ' 0.0.0.0 ',
            MCP_HTTP_PORT: '8080',
            MCP_API_KEY: ' secret ',
            MCP_HTTP_ALLOWED_HOSTS: 'mcp.example.com, ,api.example.com',
            MCP_SESSION_IDLE_TIMEOUT_MS: '0',
        });
        expect(config).toEqual({
            host: '0.0.0.0',
            port: 8080,
            apiKey: 'secret',
            allowedHosts: ['mcp.example.com', 'api.example.com'],
            idleTimeoutMs: 0,
        });
    });

    it('refuses a non-loopback bind without a key', () => {
        const result = resolveHttpConfig({ MCP_HTTP_HOST: '0.0.0.0', MCP_API_KEY: '  ' });
        expect(result.config).toBeUndefined();
        expect(result.error).toMatch(/Refusing to listen on 0\.0\.0\.0/);
    });

    it('allows a non-loopback bind without a key only when explicitly opted in', () => {
        const result = resolveHttpConfig({ MCP_HTTP_HOST: '0.0.0.0', MCP_ALLOW_UNAUTHENTICATED: 'true' });
        expect(result.error).toBeUndefined();
        expect(result.config?.apiKey).toBeUndefined();
    });
});

interface Reply {
    status: number;
    headers: Record<string, string | string[] | undefined>;
    body: string;
}

/** Sends a raw HTTP request (node:http lets tests set the Host header, fetch does not). */
function send(port: number, method: string, headers: Record<string, string>, body?: string): Promise<Reply> {
    return new Promise((resolve, reject) => {
        const req = httpRequest({ host: '127.0.0.1', port, path: '/mcp', method, headers }, (res) => {
            let data = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => (data += chunk));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data }));
        });
        req.on('error', reject);
        if (body !== undefined) {
            req.write(body);
        }
        req.end();
    });
}

/** Parses a JSON body or the first `data:` line of an SSE body. */
function message(reply: Reply): any {
    const sse = reply.body.split('\n').find((line) => line.startsWith('data: '));
    return JSON.parse(sse ? sse.slice(6) : reply.body);
}

const MCP_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

const INITIALIZE = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1.0.0' } },
});

let server: Server | undefined;
let mcp: McpHttpApp | undefined;

async function start(overrides: Partial<HttpConfig> = {}): Promise<number> {
    mcp = createHttpApp({ host: '127.0.0.1', port: 0, allowedHosts: [], idleTimeoutMs: 60_000, ...overrides });
    server = await new Promise<Server>((resolve) => {
        const s = mcp!.app.listen(0, '127.0.0.1', () => resolve(s));
    });
    return (server.address() as AddressInfo).port;
}

async function initialize(port: number, headers: Record<string, string> = {}): Promise<string> {
    const reply = await send(port, 'POST', { ...MCP_HEADERS, ...headers }, INITIALIZE);
    expect(reply.status).toBe(200);
    expect(message(reply).result.serverInfo.name).toBeTruthy();
    const sid = reply.headers['mcp-session-id'];
    expect(typeof sid).toBe('string');
    return sid as string;
}

afterEach(async () => {
    await mcp?.closeAllSessions();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
    mcp = undefined;
});

describe('createHttpApp', () => {
    it('initializes a session and lists tools over it', async () => {
        const port = await start();
        const sid = await initialize(port);
        expect(mcp!.sessionCount()).toBe(1);

        const headers = { ...MCP_HEADERS, 'mcp-session-id': sid, 'mcp-protocol-version': '2025-11-25' };
        await send(port, 'POST', headers, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
        const list = await send(port, 'POST', headers, JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }));
        expect(list.status).toBe(200);
        expect(message(list).result.tools.length).toBeGreaterThan(0);
    });

    it('closes a session on DELETE and then answers 404 for it', async () => {
        const port = await start();
        const sid = await initialize(port);
        const headers = { ...MCP_HEADERS, 'mcp-session-id': sid, 'mcp-protocol-version': '2025-11-25' };

        expect((await send(port, 'DELETE', headers)).status).toBe(200);
        expect(mcp!.sessionCount()).toBe(0);
        expect((await send(port, 'GET', headers)).status).toBe(404);
    });

    it('rejects a non-initialize POST without a session', async () => {
        const port = await start();
        const reply = await send(port, 'POST', MCP_HEADERS, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
        expect(reply.status).toBe(400);
        expect(message(reply).error.message).toMatch(/No valid session ID/);
    });

    it('requires the session header on GET and DELETE', async () => {
        const port = await start();
        for (const method of ['GET', 'DELETE']) {
            const reply = await send(port, method, MCP_HEADERS);
            expect(reply.status).toBe(400);
            expect(message(reply).error.message).toMatch(/Mcp-Session-Id header is required/);
        }
    });

    it('answers 404 for an unknown session id', async () => {
        const port = await start();
        const reply = await send(port, 'POST', { ...MCP_HEADERS, 'mcp-session-id': 'nope' }, INITIALIZE);
        expect(reply.status).toBe(404);
        expect(message(reply).error.code).toBe(-32001);
    });

    it('maps malformed JSON to a JSON-RPC parse error', async () => {
        const port = await start();
        const reply = await send(port, 'POST', MCP_HEADERS, '{not json');
        expect(reply.status).toBe(400);
        expect(message(reply).error.code).toBe(-32700);
    });

    it('rejects a foreign Host header (DNS rebinding protection)', async () => {
        const port = await start();
        const reply = await send(port, 'POST', { ...MCP_HEADERS, Host: `evil.example:${port}` }, INITIALIZE);
        expect(reply.status).toBe(403);
        expect(mcp!.sessionCount()).toBe(0);
    });

    it('accepts a Host listed in allowedHosts', async () => {
        const port = await start({ host: '0.0.0.0', allowedHosts: ['mcp.example.com'] });
        await initialize(port, { Host: 'mcp.example.com' });
    });

    describe('with an API key', () => {
        it('answers 401 with WWW-Authenticate when the key is missing or wrong', async () => {
            const port = await start({ apiKey: 'secret' });
            for (const headers of [{}, { Authorization: 'Bearer wrong' }, { 'X-API-Key': 'wrong' }]) {
                const reply = await send(port, 'POST', { ...MCP_HEADERS, ...headers }, INITIALIZE);
                expect(reply.status).toBe(401);
                expect(reply.headers['www-authenticate']).toBe('Bearer');
            }
            expect(mcp!.sessionCount()).toBe(0);
        });

        it('accepts the key as a Bearer token or an X-API-Key header', async () => {
            const port = await start({ apiKey: 'secret' });
            await initialize(port, { Authorization: 'Bearer secret' });
            await initialize(port, { 'X-API-Key': 'secret' });
            expect(mcp!.sessionCount()).toBe(2);
        });
    });

    describe('session housekeeping', () => {
        it('closes only sessions idle for at least the timeout', async () => {
            const port = await start({ idleTimeoutMs: 1000 });
            await initialize(port);
            expect(mcp!.closeIdleSessions(Date.now())).toBe(0);
            expect(mcp!.closeIdleSessions(Date.now() + 1000)).toBe(1);
            expect(mcp!.sessionCount()).toBe(0);
        });

        it('never closes idle sessions when the timeout is 0', async () => {
            const port = await start({ idleTimeoutMs: 0 });
            await initialize(port);
            expect(mcp!.closeIdleSessions(Number.MAX_SAFE_INTEGER)).toBe(0);
            expect(mcp!.sessionCount()).toBe(1);
        });

        it('closes every session on shutdown', async () => {
            const port = await start();
            await initialize(port);
            await initialize(port);
            await mcp!.closeAllSessions();
            expect(mcp!.sessionCount()).toBe(0);
        });
    });
});
