#!/usr/bin/env node

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import dotenv from 'dotenv';

import {
    closePool,
    formatDatabaseConnectionError,
    verifyDatabaseConnection,
} from './config/database';
import { createHttpApp, McpHttpApp, resolveHttpConfig } from './http';
import { createMcpServer } from './server';
import { formatHostForUrl } from './utils/httpAuth';

// quiet: dotenv 17 logs to stdout by default, which corrupts the stdio JSON-RPC stream.
dotenv.config({ quiet: true });

let httpApp: McpHttpApp | undefined;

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

async function main() {
    if ((process.env.MCP_TRANSPORT || 'stdio') !== 'http') {
        await checkDatabaseAtStartup(false);
        await createMcpServer().connect(new StdioServerTransport());
        console.error('MCP Server running on stdio');
        return;
    }

    const { config, error } = resolveHttpConfig(process.env);
    if (!config) {
        console.error(error);
        process.exit(1);
    }

    await checkDatabaseAtStartup(true);
    httpApp = createHttpApp(config);

    if (config.idleTimeoutMs > 0) {
        const sweep = setInterval(() => httpApp?.closeIdleSessions(), Math.min(config.idleTimeoutMs, 60_000));
        sweep.unref();
    }

    httpApp.app.listen(config.port, config.host, () => {
        console.error(`MCP Server running on http://${formatHostForUrl(config.host)}:${config.port}/mcp`);
        console.error(
            config.apiKey
                ? 'HTTP API key authentication: enabled'
                : 'HTTP API key authentication: disabled (set MCP_API_KEY to enable)'
        );
    });
}

async function shutdown() {
    await httpApp?.closeAllSessions();
    await closePool();
    process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main().catch((err) => {
    console.error('Fatal error starting MCP server:', err);
    process.exit(1);
});
