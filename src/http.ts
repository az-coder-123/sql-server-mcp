import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import express from 'express';

import { createSessionStore, getSessionId, sendJsonRpcError } from './httpSessions';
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

export interface McpHttpApp {
    app: express.Express;
    /** Number of open sessions. */
    sessionCount(): number;
    /** Closes sessions idle for at least idleTimeoutMs at time `now`; returns how many. */
    closeIdleSessions(now?: number): number;
    /** Closes every session (shutdown). */
    closeAllSessions(): Promise<void>;
}

type Handler = (req: express.Request, res: express.Response) => Promise<void>;

/** Wraps a route handler: unexpected errors are logged and answered with a JSON-RPC 500. */
function handle(fn: Handler): Handler {
    return async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            console.error(`Error handling MCP ${req.method} request:`, error);
            if (!res.headersSent) {
                sendJsonRpcError(res, 500, -32603, 'Internal server error');
            }
        }
    };
}

function requireApiKey(apiKey: string): express.RequestHandler {
    return (req, res, next) => {
        if (!isValidApiKey(extractApiKey(req.headers), apiKey)) {
            res.setHeader('WWW-Authenticate', 'Bearer');
            sendJsonRpcError(res, 401, -32001, 'Unauthorized: Invalid or missing API key');
            return;
        }
        next();
    };
}

function jsonParseErrors(err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) {
    if (err instanceof SyntaxError && (err as { status?: number }).status === 400) {
        sendJsonRpcError(res, 400, -32700, 'Parse error: Invalid JSON');
        return;
    }
    next(err);
}

/**
 * Builds the Streamable HTTP app: Host validation (via the SDK), optional API key,
 * one transport and one MCP server per session, 404 for unknown sessions.
 * Starts no timers and opens no sockets; the caller listens and schedules the sweep.
 */
export function createHttpApp(config: HttpConfig): McpHttpApp {
    const sessions = createSessionStore(config.idleTimeoutMs);

    // createMcpExpressApp parses JSON bodies and validates the Host header (DNS rebinding
    // protection, required by the MCP spec for local servers): automatically on loopback,
    // or against allowedHosts when set (e.g. the public name behind a reverse proxy).
    const app = createMcpExpressApp({
        host: config.host,
        allowedHosts: config.allowedHosts.length > 0 ? config.allowedHosts : undefined,
    });
    if (config.apiKey) {
        app.use('/mcp', requireApiKey(config.apiKey));
    }
    app.use(jsonParseErrors);

    app.post(
        '/mcp',
        handle(async (req, res) => {
            if (getSessionId(req)) {
                await sessions.withSession(req, res, req.body);
            } else if (isInitializeRequest(req.body)) {
                await sessions.startSession(req, res);
            } else {
                sendJsonRpcError(res, 400, -32000, 'Bad Request: No valid session ID provided');
            }
        })
    );
    app.get('/mcp', handle((req, res) => sessions.withSession(req, res)));
    app.delete('/mcp', handle((req, res) => sessions.withSession(req, res)));

    return {
        app,
        sessionCount: () => sessions.count(),
        closeIdleSessions: (now = Date.now()) => sessions.closeIdle(now),
        closeAllSessions: () => sessions.closeAll(),
    };
}
