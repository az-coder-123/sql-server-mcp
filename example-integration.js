/**
 * Example client for the REST wrapper (docs/rest-wrapper.md). Needs Node.js 20+ (global fetch).
 *
 *   MCP_TRANSPORT=http npm start      # 1. MCP server
 *   node rest-wrapper.js              # 2. REST wrapper
 *   node example-integration.js       # 3. this example (REST_API_KEY if the wrapper requires one)
 */
const BASE_URL = process.env.REST_URL || 'http://127.0.0.1:4000/api';
const API_KEY = process.env.REST_API_KEY || '';

/** Calls the wrapper and returns its JSON body; throws with the server's message on failure. */
async function api(method, path, body) {
    const response = await fetch(`${BASE_URL}${path}`, {
        method,
        headers: {
            'Content-Type': 'application/json',
            ...(API_KEY ? { Authorization: `Bearer ${API_KEY}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await response.json();
    if (!json.success) {
        const { message, suggestion } = json.error || {};
        throw new Error(`${method} ${path} -> ${response.status}: ${message}${suggestion ? ` (${suggestion})` : ''}`);
    }
    return json;
}

async function main() {
    const health = await api('GET', '/health');
    console.log('Connected to', health.serverInfo.name, health.serverInfo.version);

    const databases = await api('GET', '/databases');
    console.log('Databases:', databases.data.map((d) => d.name).join(', '));

    const tables = await api('GET', '/tables?schema=dbo');
    console.log(`Tables in dbo: ${tables.count}`);

    const first = tables.data[0];
    if (first) {
        const table = await api('GET', `/tables/${encodeURIComponent(first.name)}?schema=dbo`);
        console.log(`Columns of ${first.name}:`, table.data.map((c) => `${c.name} ${c.dataType}`).join(', '));
    }

    const query = await api('POST', '/query', { sqlQuery: 'SELECT name, create_date FROM sys.tables ORDER BY create_date DESC' });
    console.log(`Latest tables (${query.data.rowCount} rows):`, query.data.rows);

    try {
        await api('POST', '/query', { sqlQuery: 'DELETE FROM dbo.Users' });
    } catch (error) {
        console.log('Rejected as expected:', error.message);
    }
}

main().catch((error) => {
    console.error(error.message);
    process.exit(1);
});
