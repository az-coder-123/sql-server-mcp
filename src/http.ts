import { randomUUID } from 'node:crypto';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import express from 'express';

import { createMcpServer } from './server';
import { extractApiKey, isLoopbackHost, isValidApiKey } from './utils/httpAuth';

export interface HttpConfig {
    host: string;
    port: number;
    apiKey?: string;
    /** Host header names accepted besides loopback (DNS rebinding protection). */
    allowedHosts: string[];
    /** Sessions idle longer than this are closed; 0 disables. */
    idleTimeoutMs: number;
}

/**
 * Reads HTTP settings from the environment. Returns an error message instead of a config
 * when the server would listen on a non-loopback address without authentication.
 */
export function resolveHttpConfig(env: NodeJS.ProcessEnv): { config?: HttpConfig; error?: string } {
    const host = env.MCP_HTTP_HOST?.trim() || '127.0.0.1';
    const apiKey = env.MCP_API_KEY?.trim() || undefined;

    if (!apiKey && !isLoopbackHost(host) && env.MCP_ALLOW_UNAUTHENTICATED !== 'true') {
        return {
            error:
                `Refusing to listen on ${host} without authentication. ` +
                'Set MCP_API_KEY, bind MCP_HTTP_HOST to a loopback address, ' +
                'or set MCP_ALLOW_UNAUTHENTICATED=true if access is restricted elsewhere (e.g. a reverse proxy).',
        };
    }

    return {
        config: {
            host,
            port: parseInt(env.MCP_HTTP_PORT || '3000', 10),
            apiKey,
            allowedHosts: (env.MCP_HTTP_ALLOWED_HOSTS || '')
                .split(',')
                .map((h) => h.trim())
                .filter((h) => h.length > 0),
            idleTimeoutMs: parseInt(env.MCP_SESSION_IDLE_TIMEOUT_MS || '1800000', 10),
        },
    };
}

function sendJsonRpcError(res: express.Response, status: number, code: number, message: string) {
    res.status(status).json({ jsonrpc: '2.0', error: { code, message }, id: null });
}

function getSessionId(req: express.Request): string | undefined {
    const header = req.headers['mcp-session-id'];
    return typeof header === 'string' ? header : undefined;
}

export interface McpHttpApp {
    app: express.Express;
    /** Number of open sessions. */
    sessionCount(): number;
    /** Closes sessions idle for at least idleTimeoutMs at time `now`; returns how many. */
    closeIdleSessions(now?: number): number;
    /** Closes every session (shutdown). */
    closeAllSessions(): Promise<void>;
}

/**
 * Builds the Streamable HTTP app: Host validation (via the SDK), optional API key,
 * one transport and one MCP server per session, 404 for unknown sessions.
 * Starts no timers and opens no sockets; the caller listens and schedules the sweep.
 */
export function createHttpApp(config: HttpConfig): McpHttpApp {
    const transports = new Map<string, StreamableHTTPServerTransport>();
    const lastSeen = new Map<string, number>();
    const touch = (sid: string) => lastSeen.set(sid, Date.now());
    const forget = (sid: string) => {
        transports.delete(sid);
        lastSeen.delete(sid);
    };

    // createMcpExpressApp parses JSON bodies and validates the Host header (DNS rebinding
    // protection, required by the MCP spec for local servers): automatically on loopback,
    // or against allowedHosts when set (e.g. the public name behind a reverse proxy).
    const app = createMcpExpressApp({
        host: config.host,
        allowedHosts: config.allowedHosts.length > 0 ? config.allowedHosts : undefined,
    });

    if (config.apiKey) {
        const apiKey = config.apiKey;
        app.use('/mcp', (req, res, next) => {
            if (!isValidApiKey(extractApiKey(req.headers), apiKey)) {
                res.setHeader('WWW-Authenticate', 'Bearer');
                sendJsonRpcError(res, 401, -32001, 'Unauthorized: Invalid or missing API key');
                return;
            }
            next();
        });
    }

    app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
        if (err instanceof SyntaxError && (err as { status?: number }).status === 400) {
            sendJsonRpcError(res, 400, -32700, 'Parse error: Invalid JSON');
            return;
        }
        next(err);
    });

    /** Runs a request against an existing session, or answers 400/404. */
    async function withSession(req: express.Request, res: express.Response, body?: unknown) {
        const sessionId = getSessionId(req);
        if (!sessionId) {
            sendJsonRpcError(res, 400, -32000, 'Bad Request: Mcp-Session-Id header is required');
            return;
        }
        const transport = transports.get(sessionId);
        if (!transport) {
            sendJsonRpcError(res, 404, -32001, 'Session not found');
            return;
        }
        touch(sessionId);
        await transport.handleRequest(req, res, body);
    }

    async function startSession(req: express.Request, res: express.Response) {
        const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (sid) => {
                transports.set(sid, transport);
                touch(sid);
            },
        });
        transport.onclose = () => {
            if (transport.sessionId) {
                forget(transport.sessionId);
            }
        };
        await createMcpServer().connect(transport);
        await transport.handleRequest(req, res, req.body);
    }

    const handle =
        (fn: (req: express.Request, res: express.Response) => Promise<void>) =>
        async (req: express.Request, res: express.Response) => {
            try {
                await fn(req, res);
            } catch (error) {
                console.error(`Error handling MCP ${req.method} request:`, error);
                if (!res.headersSent) {
                    sendJsonRpcError(res, 500, -32603, 'Internal server error');
                }
            }
        };

    app.post(
        '/mcp',
        handle(async (req, res) => {
            if (getSessionId(req)) {
                await withSession(req, res, req.body);
            } else if (isInitializeRequest(req.body)) {
                await startSession(req, res);
            } else {
                sendJsonRpcError(res, 400, -32000, 'Bad Request: No valid session ID provided');
            }
        })
    );
    app.get('/mcp', handle((req, res) => withSession(req, res)));
    app.delete('/mcp', handle((req, res) => withSession(req, res)));

    return {
        app,
        sessionCount: () => transports.size,
        closeIdleSessions(now = Date.now()) {
            if (config.idleTimeoutMs <= 0) {
                return 0;
            }
            let closed = 0;
            for (const [sid, seen] of lastSeen.entries()) {
                if (now - seen < config.idleTimeoutMs) {
                    continue;
                }
                const transport = transports.get(sid);
                forget(sid);
                closed++;
                transport?.close().catch((error) => console.error(`Error closing idle session ${sid}:`, error));
            }
            return closed;
        },
        async closeAllSessions() {
            for (const [sid, transport] of [...transports.entries()]) {
                await transport.close().catch((error) => console.error(`Error closing session ${sid}:`, error));
            }
            transports.clear();
            lastSeen.clear();
        },
    };
}
