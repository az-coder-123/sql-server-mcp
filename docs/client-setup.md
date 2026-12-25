# Client setup

Status: current. How to register the server with each MCP client, over stdio or HTTP, and how to
serve several databases. Variables are described once in the [README configuration table](../README.md#configuration).

## Choose a transport

| Transport | The client… | Use when |
| --- | --- | --- |
| stdio (default) | starts `node dist/index.js` itself, one process per client window | The client runs on the machine that can reach SQL Server |
| Streamable HTTP | connects to a URL of a server you started | One shared server, a remote host, or a client that only supports URLs. Setup: [http-transport.md](http-transport.md) |

Each stdio process holds one connection pool to one database. Database credentials live either in the
client's `env` block (stdio) or in the server's `.env` (HTTP), never in both.

## stdio configurations

Build first (`npm run build`). Replace `<path-to-repo>` with the absolute path of your clone; on
Windows use forward slashes or escaped backslashes (`C:/src/sql-server-mcp/dist/index.js`).

### Claude Code

```bash
claude mcp add sql-server \
  -e DB_HOST=localhost -e DB_NAME=MyDatabase -e DB_USER=readonly_user -e DB_PASSWORD='<your_password>' \
  -- node <path-to-repo>/dist/index.js
```

Add `--scope project` to write `.mcp.json` for the whole team; keep the password out of it by
setting `DB_PASSWORD` in your shell instead.

### Claude Desktop, Cursor, Windsurf, Gemini CLI and Cline

These clients share the `mcpServers` shape:

```json
{
  "mcpServers": {
    "sql-server": {
      "command": "node",
      "args": ["<path-to-repo>/dist/index.js"],
      "env": {
        "DB_HOST": "localhost",
        "DB_NAME": "MyDatabase",
        "DB_USER": "readonly_user",
        "DB_PASSWORD": "<your_password>"
      }
    }
  }
}
```

| Client | Config file |
| --- | --- |
| Claude Desktop | macOS `~/Library/Application Support/Claude/claude_desktop_config.json`; Windows `%APPDATA%\Claude\claude_desktop_config.json` |
| Cursor | `.cursor/mcp.json` in the project, or `~/.cursor/mcp.json` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` |
| Gemini CLI | `.gemini/settings.json` in the project, or `~/.gemini/settings.json` |
| Cline | Cline panel → MCP Servers → Configure (`cline_mcp_settings.json`) |

Restart the client (or reload its MCP servers) after editing.

### VS Code (GitHub Copilot)

VS Code uses `servers` instead of `mcpServers` and can prompt for the password, so it is never stored.
Copy [.vscode/mcp.example.json](../.vscode/mcp.example.json) to `.vscode/mcp.json` (git-ignored) and
set the database fields. Its `${input:dbPassword}` entry asks for the password on first start.

## HTTP configurations

Start the server first ([http-transport.md](http-transport.md)). The URL below assumes the defaults;
add the API key header when `MCP_API_KEY` is set.

| Client | Configuration |
| --- | --- |
| Claude Code | `claude mcp add --transport http sql-server http://127.0.0.1:3000/mcp --header "Authorization: Bearer <key>"` |
| VS Code | `.vscode/mcp.json`: `{"servers": {"sql-server": {"type": "http", "url": "…/mcp", "headers": {"Authorization": "Bearer <key>"}}}}` |
| Cursor | `{"mcpServers": {"sql-server": {"url": "…/mcp", "headers": {"Authorization": "Bearer <key>"}}}}` |
| Cline | `{"mcpServers": {"sql-server": {"type": "streamableHttp", "url": "…/mcp", "headers": {…}}}}` |
| Windsurf | `{"mcpServers": {"sql-server": {"serverUrl": "…/mcp", "headers": {…}}}}` |
| Gemini CLI | `{"mcpServers": {"sql-server": {"httpUrl": "…/mcp", "headers": {…}}}}` |
| Claude Desktop | Launches stdio servers only; bridge with [`mcp-remote`](https://www.npmjs.com/package/mcp-remote): `"command": "npx", "args": ["-y", "mcp-remote", "…/mcp", "--header", "Authorization: Bearer <key>"]` (add `--allow-http` for a non-local `http://` URL) |

## Several databases or projects

One server instance serves one `DB_NAME` (tools that take a `databaseName` argument can still read
other databases the login can access). For more, register one entry per database:

```json
{
  "mcpServers": {
    "sales-db":   { "command": "node", "args": ["<path-to-repo>/dist/index.js"], "env": { "DB_NAME": "Sales",   "DB_HOST": "localhost", "DB_USER": "readonly_user", "DB_PASSWORD": "<your_password>" } },
    "billing-db": { "command": "node", "args": ["<path-to-repo>/dist/index.js"], "env": { "DB_NAME": "Billing", "DB_HOST": "localhost", "DB_USER": "readonly_user", "DB_PASSWORD": "<your_password>" } }
  }
}
```

- Projects are isolated by construction over stdio: each client window starts its own process with
  its own `env`, so put the entry in each project's client config (`.cursor/mcp.json`, `.vscode/mcp.json`,
  `.mcp.json`) rather than in a global one.
- One clone serves every project; point `args` at the same `dist/index.js`.
- Over HTTP, run one server per database on different ports.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Tools appear but every call fails with a connection error | The startup line in the server log (stderr) names the host, port and database it tried, with a hint. Check `DB_HOST`/`DB_PORT`, that SQL Server accepts TCP, and the firewall. Old configs that use `DB_SERVER`/`DB_DATABASE` are ignored: the names are `DB_HOST`/`DB_NAME`. |
| `Login failed for user` | Wrong `DB_USER`/`DB_PASSWORD`, or SQL authentication is disabled on the instance. |
| Certificate or TLS error | Local or Docker instance with a self-signed certificate: set `DB_TRUST_SERVER_CERT=true`. |
| Client shows no tools | Run `npm run build`, check the `args` path, then `npm run smoke:stdio` from the repo. The server writes logs to stderr only; most clients show them in their MCP log view. |
