# HTTP transport

Status: current. Running the server as one long-lived process that MCP clients reach by URL
(MCP Streamable HTTP). Client configuration is in [client-setup.md](client-setup.md#http-configurations);
variables are defined in the [README configuration table](../README.md#configuration). Source:
[src/http.ts](../src/http.ts).

## Start

```bash
npm run build
MCP_TRANSPORT=http MCP_API_KEY='<long-random-key>' npm start
# stderr: MCP Server running on http://127.0.0.1:3000/mcp
```

Windows PowerShell: `$env:MCP_TRANSPORT = "http"; $env:MCP_API_KEY = "<key>"; npm start`.
The same variables can live in `.env`.

Startup rules:

1. The settings are read. A non-loopback `MCP_HTTP_HOST` without `MCP_API_KEY` stops the server
   with an error, unless `MCP_ALLOW_UNAUTHENTICATED=true`.
2. The server runs `SELECT 1` against the database. On failure it exits with a hint (stdio mode only
   logs a warning and retries on the next tool call).
3. It listens on `MCP_HTTP_HOST:MCP_HTTP_PORT`, endpoint `/mcp`.

## Endpoint behaviour

| Request | Result |
| --- | --- |
| `Host` header not accepted (checked first) | `403` (see [Host validation](#host-validation)) |
| Body that is not JSON | `400`, JSON-RPC `-32700` |
| No valid key, when `MCP_API_KEY` is set | `401`, `WWW-Authenticate: Bearer` |
| `POST` `initialize` without `mcp-session-id` | New session; the id is returned in the `mcp-session-id` response header |
| `POST` anything else without `mcp-session-id` | `400` |
| `GET` (SSE stream) or `DELETE` (end session) without `mcp-session-id` | `400` |
| Any request with an unknown or expired `mcp-session-id` | `404`; the client should initialize again |

Each session has its own transport and MCP server instance. A session with no request for
`MCP_SESSION_IDLE_TIMEOUT_MS` is closed (checked at least once a minute); `0` keeps sessions until the
client sends `DELETE`. On `SIGINT`/`SIGTERM` all sessions and the connection pool are closed.

## Host validation

The MCP specification requires local servers to validate the `Host` header against DNS rebinding.

| `MCP_HTTP_ALLOWED_HOSTS` | Bind address | Accepted `Host` names |
| --- | --- | --- |
| set | any | Only the listed names. Add `localhost` too if you also call the server locally. |
| unset | `127.0.0.1`, `localhost` or `::1` | `localhost`, `127.0.0.1`, `[::1]` |
| unset | any other | Not checked; the API key is the only protection |

Behind a reverse proxy that forwards the public name (IIS ARR does by default), list that name:
`MCP_HTTP_ALLOWED_HOSTS=mcp.example.com`.

## Exposing the server

Keep the default loopback bind and put a reverse proxy with TLS in front. The proxy must pass
`Authorization` (or `X-API-Key`) and `mcp-session-id`, and must not buffer `text/event-stream`
responses. Nginx example:

```nginx
location /mcp {
    proxy_pass http://127.0.0.1:3000/mcp;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_buffering off;
    proxy_read_timeout 1h;
}
```

with `MCP_HTTP_ALLOWED_HOSTS=<public host name>`. Binding to `0.0.0.0` directly requires
`MCP_API_KEY`; anyone who reaches the port with the key can call every tool as `DB_USER`.

## Test with MCP Inspector or curl

MCP Inspector: `npx @modelcontextprotocol/inspector`, transport **Streamable HTTP**, URL
`http://127.0.0.1:3000/mcp`, header `Authorization: Bearer <key>`, then **List Tools**.

curl (bash). The `Accept` header must list both types, otherwise the server answers `406`:

```bash
URL=http://127.0.0.1:3000/mcp
H=(-H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -H 'Authorization: Bearer <key>')

# 1. Initialize and read the session id from the response headers
curl -si "${H[@]}" -X POST $URL -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}' | grep -i mcp-session-id

S=(-H 'mcp-session-id: <id>' -H 'mcp-protocol-version: 2025-11-25')
# 2. Confirm, list tools, call one
curl -s "${H[@]}" "${S[@]}" -X POST $URL -d '{"jsonrpc":"2.0","method":"notifications/initialized"}'
curl -s "${H[@]}" "${S[@]}" -X POST $URL -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
curl -s "${H[@]}" "${S[@]}" -X POST $URL -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_databases","arguments":{}}}'
# 3. End the session
curl -s "${H[@]}" "${S[@]}" -X DELETE $URL
```

Responses arrive as server-sent events (`event: message` / `data: {…}`). On Windows call `curl.exe`,
not the PowerShell alias.

## From your own code

Use an MCP SDK rather than raw JSON-RPC; it handles sessions and SSE. TypeScript:

```ts
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const client = new Client({ name: 'my-app', version: '1.0.0' });
await client.connect(
    new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3000/mcp'), {
        requestInit: { headers: { Authorization: `Bearer ${process.env.MCP_API_KEY}` } },
    })
);
const result = await client.callTool({ name: 'list_tables', arguments: { schema: 'dbo' } });
await client.close();
```

Python (`pip install mcp`): `streamablehttp_client(url, headers=…)` with `ClientSession`, as in the
[Python SDK README](https://github.com/modelcontextprotocol/python-sdk). Applications that cannot use
an SDK can use the [REST wrapper](rest-wrapper.md).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Server exits at start: "Refusing to listen on …" | Set `MCP_API_KEY`, bind to loopback, or (only behind another access control) `MCP_ALLOW_UNAUTHENTICATED=true`. |
| Server exits at start with "Failed to connect to SQL Server" | Fix the database settings named in the hint; HTTP mode needs the database at startup. |
| `401` | Key missing or different from `MCP_API_KEY`. |
| `403` | `Host` not accepted: add the public name to `MCP_HTTP_ALLOWED_HOSTS`. |
| `404 Session not found` after a server restart | Expected: sessions live in memory. The client re-initializes. |
| `406 Not Acceptable` | Send `Accept: application/json, text/event-stream`. |
| Client hangs behind a proxy | Disable response buffering for `/mcp`. |
