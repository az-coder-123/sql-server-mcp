#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import dotenv from 'dotenv';
import express from 'express';
import { z } from 'zod';

import { invalidateCache } from './cache/schemaCache';
import { closePool } from './config/database';
import { executeReadQuery } from './tools/queryTools';
import {
    describeTable,
    getTableRelationships,
    listDatabases,
    listTables,
    searchTables,
} from './tools/schemaTools';
import { ToolResult } from './types';

dotenv.config();

function formatResult(result: ToolResult) {
    if (result.success) {
        return {
            content: [{ type: 'text' as const, text: JSON.stringify(result.data, null, 2) }],
        };
    }
    return {
        content: [{ type: 'text' as const, text: JSON.stringify(result.error, null, 2) }],
        isError: true,
    };
}

// --- Create MCP Server ---

const server = new McpServer({
    name: 'sql-server-mcp',
    version: '1.0.0',
}, {
    capabilities: {
        tools: {},
    },
});

// --- Register Tools ---

server.tool(
    'list_databases',
    'List all user-accessible databases on the SQL Server instance',
    {},
    async () => formatResult(await listDatabases()),
);

server.tool(
    'list_tables',
    'List all tables and views in a database schema',
    { schema: z.string().optional().describe('Schema name (default: dbo)') },
    async ({ schema }) => formatResult(await listTables(schema)),
);

server.tool(
    'describe_table',
    'Get column details (name, type, PK, description) for a table',
    {
        tableName: z.string().describe('Name of the table to describe'),
        schema: z.string().optional().describe('Schema name (default: dbo)'),
    },
    async ({ tableName, schema }) => formatResult(await describeTable(tableName, schema)),
);

server.tool(
    'get_table_relationships',
    'Get foreign key relationships for a table (helps with JOINs)',
    {
        tableName: z.string().describe('Name of the table'),
        schema: z.string().optional().describe('Schema name (default: dbo)'),
    },
    async ({ tableName, schema }) => formatResult(await getTableRelationships(tableName, schema)),
);

server.tool(
    'search_tables',
    'Search for tables/columns/descriptions matching a keyword',
    { keyword: z.string().describe('Search keyword to match table names, column names, or descriptions') },
    async ({ keyword }) => formatResult(await searchTables(keyword)),
);

server.tool(
    'execute_read_query',
    'Execute a read-only SQL SELECT query (automatically validated and row-limited)',
    { sqlQuery: z.string().describe('T-SQL SELECT query to execute') },
    async ({ sqlQuery }) => formatResult(await executeReadQuery(sqlQuery)),
);

server.tool(
    'clear_cache',
    'Clear the schema metadata cache to force fresh data from the database',
    {},
    async () => {
        invalidateCache();
        return { content: [{ type: 'text' as const, text: 'Cache cleared successfully.' }] };
    },
);

// --- Start Server ---

async function main() {
    const transport = process.env.MCP_TRANSPORT || 'stdio';

    if (transport === 'http') {
        const app = express();
        const port = parseInt(process.env.MCP_HTTP_PORT || '3000', 10);
        const transports: Record<string, SSEServerTransport> = {};

        app.get('/sse', async (req, res) => {
            const sseTransport = new SSEServerTransport('/messages', res);
            transports[sseTransport.sessionId] = sseTransport;
            res.on('close', () => {
                delete transports[sseTransport.sessionId];
            });
            await server.connect(sseTransport);
        });

        app.post('/messages', async (req, res) => {
            const sessionId = req.query.sessionId as string;
            const sseTransport = transports[sessionId];
            if (sseTransport) {
                await sseTransport.handlePostMessage(req, res);
            } else {
                res.status(400).send('Invalid session');
            }
        });

        app.listen(port, () => {
            console.error(`MCP Server running on http://localhost:${port}/sse`);
        });
    } else {
        // Default: stdio transport
        const stdioTransport = new StdioServerTransport();
        await server.connect(stdioTransport);
        console.error('MCP Server running on stdio');
    }
}

process.on('SIGINT', async () => {
    await closePool();
    process.exit(0);
});

process.on('SIGTERM', async () => {
    await closePool();
    process.exit(0);
});

main().catch((err) => {
    console.error('Fatal error starting MCP server:', err);
    process.exit(1);
});
