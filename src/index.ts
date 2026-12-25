#!/usr/bin/env node

import { randomUUID } from 'node:crypto';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import dotenv from 'dotenv';
import express from 'express';

import {
    closePool,
    formatDatabaseConnectionError,
    verifyDatabaseConnection,
} from './config/database';
import { createMcpServer } from './server';
import { extractApiKey, formatHostForUrl, isLoopbackHost, isValidApiKey } from './utils/httpAuth';

// quiet: dotenv 17 logs to stdout by default, which corrupts the stdio JSON-RPC stream.
dotenv.config({ quiet: true });

// --- Start Server ---

const transports = new Map<string, StreamableHTTPServerTransport>();
const sessionLastSeen = new Map<string, number>();

function getSessionId(req: express.Request): string | undefined {
    const header = req.headers['mcp-session-id'];
    return typeof header === 'string' ? header : undefined;
}

function sendJsonRpcError(res: express.Response, status: number, code: number, message: string) {
    res.status(status).json({
        jsonrpc: '2.0',
        error: { code, message },
        id: null,
    });
}

async function handleSessionRequest(req: express.Request, res: express.Response) {
    const sessionId = getSessionId(req);
    if (!sessionId) {
        sendJsonRpcError(res, 400, -32000, 'Bad Request: Mcp-Session-Id header is required');
        return;
    }

    const existing = transports.get(sessionId);
    if (!existing) {
        sendJsonRpcError(res, 404, -32001, 'Session not found');
        return;
    }

    touchSession(sessionId);
    try {
        await existing.handleRequest(req, res);
    } catch (error) {
        console.error(`Error handling MCP ${req.method} request:`, error);
        if (!res.headersSent) {
            sendJsonRpcError(res, 500, -32603, 'Internal server error');
        }
    }
}

/**
 * Checks the database at startup. In HTTP mode a failure is fatal (a long-running
 * service should fail fast). In stdio mode we only warn: desktop clients launch the
 * server on their own, and the pool connects lazily on the first tool call, so the
 * connection tools can still be used once the database becomes reachable.
 */
async function checkDatabaseAtStartup(fatal: boolean): Promise<void> {
    try {
        const dbTarget = await verifyDatabaseConnection();
        console.error(
            `Connected to SQL Server (${dbTarget.server}:${dbTarget.port}/${dbTarget.database})`
        );
    } catch (err) {
        console.error(formatDatabaseConnectionError(err));
        if (fatal) {
            console.error('Stopping MCP server because the database connection failed.');
            await closePool().catch(() => {});
            process.exit(1);
        }
        console.error('Continuing without a database connection; it will be retried on the next tool call.');
    }
}

function touchSession(sessionId: string) {
    sessionLastSeen.set(sessionId, Date.now());
}

function startIdleSessionSweeper(idleTimeoutMs: number) {
    if (idleTimeoutMs <= 0) {
        return;
    }
    const interval = Math.min(idleTimeoutMs, 60_000);
    const timer = setInterval(() => {
        const now = Date.now();
        for (const [sid, lastSeen] of sessionLastSeen.entries()) {
            if (now - lastSeen < idleTimeoutMs) {
                continue;
            }
            const transport = transports.get(sid);
            transports.delete(sid);
            sessionLastSeen.delete(sid);
            transport?.close().catch((error) => {
                console.error(`Error closing idle session ${sid}:`, error);
            });
        }
    }, interval);
    timer.unref();
}

async function main() {
    const transport = process.env.MCP_TRANSPORT || 'stdio';

    if (transport === 'http') {
        const allowedHosts = (process.env.MCP_HTTP_ALLOWED_HOSTS || '')
            .split(',')
            .map((h) => h.trim())
            .filter((h) => h.length > 0);
        const port = parseInt(process.env.MCP_HTTP_PORT || '3000', 10);
        const host = process.env.MCP_HTTP_HOST?.trim() || '127.0.0.1';
        const apiKey = process.env.MCP_API_KEY?.trim() || undefined;
        const allowUnauthenticated = process.env.MCP_ALLOW_UNAUTHENTICATED === 'true';
        const idleTimeoutMs = parseInt(process.env.MCP_SESSION_IDLE_TIMEOUT_MS || '1800000', 10);

        if (!apiKey && !isLoopbackHost(host) && !allowUnauthenticated) {
            console.error(
                `Refusing to listen on ${host} without authentication. ` +
                    'Set MCP_API_KEY, bind MCP_HTTP_HOST to a loopback address, ' +
                    'or set MCP_ALLOW_UNAUTHENTICATED=true if access is restricted elsewhere (e.g. a reverse proxy).'
            );
            process.exit(1);
        }

        await checkDatabaseAtStartup(true);

        // createMcpExpressApp parses JSON bodies and validates the Host header (DNS rebinding
        // protection, required by the MCP spec for local servers): automatically on loopback,
        // or against MCP_HTTP_ALLOWED_HOSTS when set (e.g. the public name behind a reverse proxy).
        const app = createMcpExpressApp({
            host,
            allowedHosts: allowedHosts.length > 0 ? allowedHosts : undefined,
        });
        startIdleSessionSweeper(idleTimeoutMs);

        if (apiKey) {
            app.use('/mcp', (req, res, next) => {
                const provided = extractApiKey(req.headers);
                if (!isValidApiKey(provided, apiKey)) {
                    res.setHeader('WWW-Authenticate', 'Bearer');
                    sendJsonRpcError(res, 401, -32001, 'Unauthorized: Invalid or missing API key');
                    return;
                }
                next();
            });
        }

        app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
            if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
                sendJsonRpcError(res, 400, -32700, 'Parse error: Invalid JSON');
                return;
            }
            next(err);
        });

        app.post('/mcp', async (req, res) => {
            const sessionId = getSessionId(req);
            try {
                if (sessionId) {
                    const existing = transports.get(sessionId);
                    if (!existing) {
                        sendJsonRpcError(res, 404, -32001, 'Session not found');
                        return;
                    }
                    touchSession(sessionId);
                    await existing.handleRequest(req, res, req.body);
                    return;
                }

                if (isInitializeRequest(req.body)) {
                    const httpTransport = new StreamableHTTPServerTransport({
                        sessionIdGenerator: () => randomUUID(),
                        onsessioninitialized: (sid) => {
                            transports.set(sid, httpTransport);
                            touchSession(sid);
                        },
                    });

                    httpTransport.onclose = () => {
                        const sid = httpTransport.sessionId;
                        if (sid) {
                            transports.delete(sid);
                            sessionLastSeen.delete(sid);
                        }
                    };

                    const sessionServer = createMcpServer();
                    await sessionServer.connect(httpTransport);
                    await httpTransport.handleRequest(req, res, req.body);
                    return;
                }

                sendJsonRpcError(res, 400, -32000, 'Bad Request: No valid session ID provided');
            } catch (error) {
                console.error('Error handling MCP POST request:', error);
                if (!res.headersSent) {
                    sendJsonRpcError(res, 500, -32603, 'Internal server error');
                }
            }
        });

        app.get('/mcp', handleSessionRequest);
        app.delete('/mcp', handleSessionRequest);

        app.listen(port, host, () => {
            console.error(`MCP Server running on http://${formatHostForUrl(host)}:${port}/mcp`);
            console.error(
                apiKey
                    ? 'HTTP API key authentication: enabled'
                    : 'HTTP API key authentication: disabled (set MCP_API_KEY to enable)'
            );
        });
    } else {
        // Default: stdio transport
        await checkDatabaseAtStartup(false);
        const server = createMcpServer();
        const stdioTransport = new StdioServerTransport();
        await server.connect(stdioTransport);
        console.error('MCP Server running on stdio');
    }
}

async function shutdown() {
    for (const [sid, transport] of transports.entries()) {
        try {
            await transport.close();
        } catch (error) {
            console.error(`Error closing transport for session ${sid}:`, error);
        }
    }
    transports.clear();
    sessionLastSeen.clear();
    await closePool();
    process.exit(0);
}

process.on('SIGINT', shutdown);

process.on('SIGTERM', shutdown);

main().catch((err) => {
    console.error('Fatal error starting MCP server:', err);
    process.exit(1);
});