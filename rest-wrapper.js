/**
 * Optional REST wrapper: plain JSON endpoints in front of the MCP server's Streamable HTTP transport,
 * for applications that cannot use an MCP client. Documentation: docs/rest-wrapper.md.
 *
 *   MCP_TRANSPORT=http npm start     # the MCP server
 *   node rest-wrapper.js             # this wrapper (run from the repository root after npm ci)
 */
const { createHash, timingSafeEqual } = require('node:crypto');
const express = require('express');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { McpError } = require('@modelcontextprotocol/sdk/types.js');

const MCP_SERVER_URL = process.env.MCP_SERVER_URL || 'http://127.0.0.1:3000/mcp';
const MCP_API_KEY = process.env.MCP_API_KEY || '';
const REST_HOST = process.env.REST_HOST || '127.0.0.1';
const REST_PORT = parseInt(process.env.REST_PORT || '4000', 10);
const REST_API_KEY = process.env.REST_API_KEY || '';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
if (!LOOPBACK.has(REST_HOST) && !REST_API_KEY) {
    console.error(`Refusing to listen on ${REST_HOST} without REST_API_KEY: the wrapper exposes execute_read_query.`);
    process.exit(1);
}

let clientPromise = null;

/** One MCP session for the wrapper's lifetime, opened on first use. */
function getClient() {
    if (!clientPromise) {
        const headers = MCP_API_KEY ? { Authorization: `Bearer ${MCP_API_KEY}` } : {};
        const client = new Client({ name: 'sql-server-mcp-rest-wrapper', version: '1.0.0' });
        const transport = new StreamableHTTPClientTransport(new URL(MCP_SERVER_URL), { requestInit: { headers } });
        clientPromise = client.connect(transport).then(() => client);
        clientPromise.catch(() => (clientPromise = null));
    }
    return clientPromise;
}

/** Runs fn with the MCP client; after a transport failure (e.g. the server restarted) opens a new session once. */
async function withClient(fn) {
    try {
        return await fn(await getClient());
    } catch (error) {
        if (error instanceof McpError) {
            throw error; // a JSON-RPC error from a live session: retrying would not help
        }
        const stale = clientPromise;
        clientPromise = null;
        if (stale) {
            await stale.then((client) => client.close()).catch(() => {});
        }
        return fn(await getClient());
    }
}

class ToolError extends Error {
    constructor(details) {
        super(details.message || 'Tool call failed');
        this.details = details;
    }
}

/** Calls a tool and returns its parsed JSON result; tool-level errors become ToolError. */
async function callTool(name, args = {}) {
    const result = await withClient((client) => client.callTool({ name, arguments: args }));
    const text = result.content?.[0]?.text ?? 'null';
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        data = text;
    }
    if (result.isError) {
        throw new ToolError(typeof data === 'object' && data ? data : { message: String(data) });
    }
    return data;
}

/** Wraps a handler: tool errors -> 400 with the server's error code and suggestion, others -> 502. */
const route = (handler) => async (req, res) => {
    try {
        res.json({ success: true, ...(await handler(req)) });
    } catch (error) {
        if (error instanceof ToolError) {
            res.status(400).json({ success: false, error: error.details });
        } else {
            console.error('MCP server error:', error);
            res.status(502).json({ success: false, error: { message: `MCP server unavailable: ${error.message}` } });
        }
    }
};

const sha256 = (value) => createHash('sha256').update(value).digest();

const withCount = (data) => ({ count: Array.isArray(data) ? data.length : undefined, data });

const app = express();
app.use(express.json());

if (REST_API_KEY) {
    app.use('/api', (req, res, next) => {
        const auth = req.headers.authorization || '';
        const key = auth.startsWith('Bearer ') ? auth.slice(7) : String(req.headers['x-api-key'] || '');
        if (!timingSafeEqual(sha256(key), sha256(REST_API_KEY))) {
            res.setHeader('WWW-Authenticate', 'Bearer');
            return res.status(401).json({ success: false, error: { message: 'Invalid or missing API key' } });
        }
        next();
    });
}

app.get(
    '/api/health',
    route(async () => {
        const client = await getClient();
        return { status: 'healthy', mcpServer: MCP_SERVER_URL, serverInfo: client.getServerVersion() };
    })
);
app.get('/api/databases', route(async () => withCount(await callTool('list_databases'))));
app.get('/api/tables', route(async (req) => withCount(await callTool('list_tables', { schema: req.query.schema || 'dbo' }))));
app.get(
    '/api/tables/:tableName',
    route(async (req) => ({ data: await callTool('describe_table', { tableName: req.params.tableName, schema: req.query.schema || 'dbo' }) }))
);
app.get(
    '/api/tables/:tableName/relationships',
    route(async (req) =>
        withCount(await callTool('get_table_relationships', { tableName: req.params.tableName, schema: req.query.schema || 'dbo' }))
    )
);
app.get('/api/search', route(async (req) => withCount(await callTool('search_tables', { keyword: String(req.query.keyword || '') }))));
app.post('/api/query', route(async (req) => ({ data: await callTool('execute_read_query', { sqlQuery: String(req.body?.sqlQuery || '') }) })));
app.delete('/api/cache', route(async () => ({ message: await callTool('clear_cache') })));
app.get(
    '/api/tools',
    route(async () => {
        const { tools } = await withClient((client) => client.listTools());
        return { count: tools.length, tools: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.inputSchema?.properties || {} })) };
    })
);

app.use((req, res) => res.status(404).json({ success: false, error: { message: 'Endpoint not found' } }));

app.listen(REST_PORT, REST_HOST, () => {
    console.error(`REST wrapper on http://${REST_HOST}:${REST_PORT}/api -> ${MCP_SERVER_URL}`);
});
