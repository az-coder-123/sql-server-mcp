# REST wrapper

Status: current, optional. [rest-wrapper.js](../rest-wrapper.js) puts plain JSON endpoints in front of
the MCP server for applications that cannot use an MCP client. It holds one MCP session, opens a new
one when the server restarts, and forwards the server's API key. Prefer an MCP SDK when you can
([http-transport.md](http-transport.md#from-your-own-code)).

## Run

From the repository root, after `npm ci` and `npm run build`:

```bash
MCP_TRANSPORT=http MCP_API_KEY='<mcp-key>' npm start        # MCP server
MCP_API_KEY='<mcp-key>' node rest-wrapper.js                # wrapper on http://127.0.0.1:4000/api
node example-integration.js                                 # sample client
```

| Variable | Default | Description |
| --- | --- | --- |
| `MCP_SERVER_URL` | `http://127.0.0.1:3000/mcp` | MCP endpoint |
| `MCP_API_KEY` | — | Sent to the MCP server as `Authorization: Bearer` |
| `REST_HOST` | `127.0.0.1` | Bind address; any other address requires `REST_API_KEY` |
| `REST_PORT` | `4000` | Port |
| `REST_API_KEY` | — | When set, callers send `Authorization: Bearer <key>` or `X-API-Key: <key>` |

## Endpoints

All responses are JSON with `success`. Failures carry `error` with `message`, and for tool errors also
`errorCode` and `suggestion`.

| Method and path | Tool | Input |
| --- | --- | --- |
| `GET /api/health` | — (opens the session) | — |
| `GET /api/databases` | `list_databases` | — |
| `GET /api/tables` | `list_tables` | `?schema=` (default `dbo`) |
| `GET /api/tables/:tableName` | `describe_table` | `?schema=` |
| `GET /api/tables/:tableName/relationships` | `get_table_relationships` | `?schema=` |
| `GET /api/search` | `search_tables` | `?keyword=` |
| `POST /api/query` | `execute_read_query` | body `{ "sqlQuery": "SELECT …" }` |
| `DELETE /api/cache` | `clear_cache` | — |
| `GET /api/tools` | `tools/list` | — |

| Status | Meaning |
| --- | --- |
| `200` | Tool succeeded; result in `data` (lists also have `count`) |
| `400` | Tool returned an error, e.g. a rejected query |
| `401` | `REST_API_KEY` set and the request has no valid key |
| `502` | MCP server unreachable or rejected the session (check `MCP_SERVER_URL` and `MCP_API_KEY`) |

```bash
curl -s -X POST http://127.0.0.1:4000/api/query \
  -H 'Content-Type: application/json' \
  -d '{"sqlQuery":"SELECT TOP 5 name FROM sys.tables"}'
```

The wrapper exposes read-only tools only. Do not publish it without `REST_API_KEY` and TLS.
