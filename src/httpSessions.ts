import { randomUUID } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express from 'express';

import { createMcpServer } from './server';

export function sendJsonRpcError(res: express.Response, status: number, code: number, message: string) {
    res.status(status).json({ jsonrpc: '2.0', error: { code, message }, id: null });
}

export function getSessionId(req: express.Request): string | undefined {
    const header = req.headers['mcp-session-id'];
    return typeof header === 'string' ? header : undefined;
}

/** Open Streamable HTTP sessions: one transport and one MCP server each. */
export interface SessionStore {
    /** Runs a request against an existing session, or answers 400/404. */
    withSession(req: express.Request, res: express.Response, body?: unknown): Promise<void>;
    /** Handles an initialize request with a new transport and server. */
    startSession(req: express.Request, res: express.Response): Promise<void>;
    count(): number;
    closeIdle(now: number): number;
    closeAll(): Promise<void>;
}

/** Session id -> transport, and session id -> time of the last request. */
interface SessionMaps {
    transports: Map<string, StreamableHTTPServerTransport>;
    lastSeen: Map<string, number>;
}

function forget({ transports, lastSeen }: SessionMaps, sid: string) {
    transports.delete(sid);
    lastSeen.delete(sid);
}

/** Closes sessions idle for at least idleTimeoutMs at time `now`; 0 disables. */
function closeIdle(maps: SessionMaps, idleTimeoutMs: number, now: number): number {
    if (idleTimeoutMs <= 0) {
        return 0;
    }
    let closed = 0;
    for (const [sid, seen] of maps.lastSeen.entries()) {
        if (now - seen < idleTimeoutMs) {
            continue;
        }
        const transport = maps.transports.get(sid);
        forget(maps, sid);
        closed++;
        transport?.close().catch((error) => console.error(`Error closing idle session ${sid}:`, error));
    }
    return closed;
}

async function closeAll(maps: SessionMaps) {
    for (const [sid, transport] of [...maps.transports.entries()]) {
        await transport.close().catch((error) => console.error(`Error closing session ${sid}:`, error));
    }
    maps.transports.clear();
    maps.lastSeen.clear();
}

export function createSessionStore(idleTimeoutMs: number): SessionStore {
    const maps: SessionMaps = { transports: new Map(), lastSeen: new Map() };
    const { transports, lastSeen } = maps;
    const touch = (sid: string) => lastSeen.set(sid, Date.now());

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
                forget(maps, transport.sessionId);
            }
        };
        await createMcpServer().connect(transport);
        await transport.handleRequest(req, res, req.body);
    }

    return {
        withSession,
        startSession,
        count: () => transports.size,
        closeIdle: (now) => closeIdle(maps, idleTimeoutMs, now),
        closeAll: () => closeAll(maps),
    };
}
