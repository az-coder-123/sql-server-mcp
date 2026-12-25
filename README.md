# SQL Server MCP

An MCP (Model Context Protocol) server that connects AI assistants to Microsoft SQL Server databases. Enables AI tools like **GitHub Copilot**, **Cursor**, **Cline**, **Claude Desktop**, and **Claude Code** to explore database schemas and execute read-only queries safely.

<div align="center">

![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-339933?logo=node.js&logoColor=white)
![SQL Server](https://img.shields.io/badge/SQL%20Server-CC2927?logo=microsoftsqlserver&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-Protocol-blue)

</div>

---

## Features

- **49 built-in tools** for comprehensive database analysis and management
- **Read-only by design** — uses `db_datareader` role, blocks all destructive SQL
- **SQL injection protection** — AST-based query validation + keyword blocklist
- **Automatic row limits** — prevents memory overflow with smart `TOP N` injection
- **AI-friendly errors** — structured error responses with actionable suggestions
- **Schema caching** — 1-hour TTL metadata cache reduces redundant DB calls
- **Unicode/Vietnamese support** — full NVARCHAR UTF-8 passthrough
- **Dual transport** — `stdio` (default) for local AI tools, Streamable HTTP (`/mcp`) for remote/shared AI clients
- **Data analysis** — table statistics, index information, and column distribution
- **Data export** — export table data to JSON or CSV format
- **Complete schema understanding** — views, constraints, stored procedures, and server info
- **Security auditing** — user management and permission analysis
- **Enhanced profiling** — detailed column distribution with pattern recognition
- **Dependency mapping** — full dependency analysis for tables and columns
- **Schema management** — comprehensive schema organization and analysis
- **Data quality validation** — integrity checks and comprehensive profiling
- **Documentation automation** — generate schema documentation and ER diagrams

---

## Available Tools

### Database & Schema (3 tools)

| Tool             | Description                                                   |
| ---------------- | ------------------------------------------------------------- |
| `list_databases` | List all user-accessible databases on the SQL Server instance |
| `list_schemas`   | List all schemas in database with table and view counts       |
| `list_tables`    | List tables and views in a specific schema                    |

### Schema Exploration (5 tools)

| Tool                      | Description                                               |
| ------------------------- | --------------------------------------------------------- |
| `describe_table`          | Get column details: name, type, nullable, PK, description |
| `get_table_relationships` | Get foreign key mappings for a table (guides JOINs)       |
| `search_tables`           | Search tables/columns/descriptions by keyword             |
| `get_view_definition`     | Get SQL definition of a view along with referenced tables |
| `list_constraints`        | List all constraints (PK, FK, Unique, Check) for a table  |

### Data Analysis (6 tools)

| Tool                       | Description                                                                         |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `get_table_statistics`     | Get table statistics including row count, size, and timestamps                      |
| `get_table_indexes`        | Get all indexes for a table with column details                                     |
| `analyze_table`            | Analyze table data to get distribution statistics for each column                   |
| `get_column_distribution`  | Get detailed distribution statistics for a specific column with pattern recognition |
| `list_stored_procedures`   | List all stored procedures and functions with parameters                            |
| `get_procedure_definition` | Get full SQL definition of a stored procedure or function                           |

### Dependencies & Usage (2 tools)

| Tool                     | Description                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| `get_table_dependencies` | Get full dependency map for a table (what it depends on and what depends on it)                 |
| `get_column_usage`       | Get detailed usage information for a specific column (views, procedures, foreign keys, indexes) |

### Data Quality (2 tools)

| Tool                      | Description                                                                      |
| ------------------------- | -------------------------------------------------------------------------------- |
| `validate_data_integrity` | Validate data integrity: orphan rows under untrusted or disabled foreign keys, fully duplicated rows, NULL counts in nullable columns |
| `get_data_profile`        | Get comprehensive data profile for a table including quality metrics             |

### Documentation (3 tools)

| Tool                                 | Description                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------ |
| `generate_schema_documentation`      | Generate comprehensive schema documentation with tables, views, columns, and relationships |
| `create_entity_relationship_diagram` | Create entity relationship diagram in Mermaid, PlantUML, or DOT format                     |
| `generate_api_documentation`         | Generate REST API documentation from database schema with inferred endpoints and schemas   |

### Migration & Comparison (2 tools)

| Tool                       | Description                                                                  |
| -------------------------- | ---------------------------------------------------------------------------- |
| `create_migration_scripts` | Generate migration scripts for schema changes with up/down migrations        |
| `compare_schemas`          | Compare two schemas to identify differences in tables, views, and procedures |

### Server & System (1 tool)

| Tool              | Description                                                       |
| ----------------- | ----------------------------------------------------------------- |
| `get_server_info` | Get SQL Server information including version, edition, and status |

### Security & Users (2 tools)

| Tool                   | Description                                  |
| ---------------------- | -------------------------------------------- |
| `list_users`           | List all database users and their roles      |
| `get_user_permissions` | Get detailed permissions for a specific user |

### Data Export & Query (3 tools)

| Tool                 | Description                                  |
| -------------------- | -------------------------------------------- |
| `execute_read_query` | Execute a validated read-only SELECT query   |
| `export_table_data`  | Export table data to JSON or CSV format      |
| `clear_cache`        | Clear the metadata cache to force fresh data |

### Database Management (3 tools)

| Tool                      | Description |
| ------------------------- | ----------- |
| `get_database_summary`    | Get comprehensive summary of a database including statistics, size, schemas, and last backup |
| `list_tables_all`         | List all tables across all databases or in a specific database |
| `search_across_databases` | Search for tables, columns, or procedures across all databases by keyword |

### Performance & Design Analysis (5 tools)

| Tool                           | Description |
| ------------------------------ | ----------- |
| `suggest_index_optimizations`  | Analyze and suggest index improvements including missing, unused, and fragmented indexes |
| `analyze_query_performance`    | Analyze query performance using execution statistics DMVs to find slow queries and bottlenecks |
| `detect_circular_dependencies` | Detect circular dependencies in foreign key relationships |
| `analyze_normalization_level`  | Analyze normalization level of tables using heuristic approach (1NF, 2NF, 3NF detection) |
| `analyze_schema_change_impact` | Analyze impact of schema changes by finding all dependent objects |

### Utilities (3 tools)

| Tool                            | Description |
| ------------------------------- | ----------- |
| `find_unused_stored_procedures` | Find stored procedures that are not executed recently or never executed |
| `list_triggers`                 | List all triggers in the database with details and dependencies |
| `audit_user_permissions`        | Audit user permissions for security analysis and compliance |

### Backup, Restore & Administration (9 tools) ⚠️

Tools marked **(writes)** change server state, need elevated permissions and carry `readOnlyHint: false` (see [Security](#security)).

| Tool                         | Description |
| ---------------------------- | ----------- |
| `list_backups`               | List recent backup history from msdb, optionally filtered by database name |
| `get_backup_header`          | Get backup metadata and header information from a .bak file |
| `get_backup_file_list`       | Get the list of data and log files contained in a backup file |
| `check_database_connections` | Check active connections to a database (useful before restore) |
| `backup_database`            | Backup a SQL Server database to a .bak file with optional compression **(writes)** |
| `restore_database`           | Restore a SQL Server database from a .bak file **(writes)** |
| `create_database`            | Create a new SQL Server database with specified options **(writes)** |
| `disconnect_database_users`  | Disconnect all users from a database by setting access mode (useful before restore) **(writes)** |
| `kill_database_sessions`     | Kill specific sessions connected to a database **(writes)** |

---

## Quick Start

### 1. Install

```bash
git clone https://github.com/az-coder-123/sql-server-mcp.git
cd sql-server-mcp
npm install
npm run build
```

### 2. Configure

Copy the environment template and fill in your SQL Server credentials:

```bash
cp .env.example .env
```

Edit `.env`:

```dotenv
DB_HOST=localhost
DB_PORT=1433
DB_NAME=MyDatabase
DB_USER=readonly_user
DB_PASSWORD=your_password
DB_ENCRYPT=true
DB_TRUST_SERVER_CERT=false
```

> **Important:** The `DB_USER` should have the `db_datareader` role only. The server blocks all write operations at the code level, but defense-in-depth at the database level is strongly recommended.

### 3. Run

```bash
# stdio mode (default — for AI tools)
npm start

# Development mode (with hot reload)
npm run dev

# HTTP mode (Streamable HTTP — for remote / shared AI clients)
MCP_TRANSPORT=http npm start
```

> See [Running in HTTP Mode](#running-in-http-mode) for Windows commands, verification steps and HTTP client configs.

---

## Running in HTTP Mode

In HTTP mode the server runs as a standalone process and exposes the MCP **Streamable HTTP** transport. AI tools connect to it by URL instead of spawning `node dist/index.js` themselves. This is useful when:

- The MCP server runs on a different machine (e.g. a jump host that can reach SQL Server)
- You want one long-running server instead of one process per AI tool / per window
- The AI tool only supports remote (URL-based) MCP servers

| Item      | Value                                                                                      |
| --------- | ------------------------------------------------------------------------------------------ |
| Endpoint  | `http://<MCP_HTTP_HOST or host>:<MCP_HTTP_PORT>/mcp` (default `http://localhost:3000/mcp`) |
| Transport | MCP Streamable HTTP (JSON-RPC 2.0 over `POST`, SSE stream over `GET`)                      |
| Sessions  | Stateful — server returns an `mcp-session-id` header on `initialize`                       |
| Auth      | Set `MCP_API_KEY` to require `Authorization: Bearer <key>` or `X-API-Key: <key>`. Required when binding to a non-loopback address |

### 1. Configure

Either set the variables in `.env`:

```dotenv
MCP_TRANSPORT=http
MCP_HTTP_PORT=3000
# Bind address (default 127.0.0.1). Use 0.0.0.0 to accept remote connections (requires MCP_API_KEY)
MCP_HTTP_HOST=127.0.0.1
# Require Authorization: Bearer <key> or X-API-Key: <key>
MCP_API_KEY=your_secret_key
```

…or pass them on the command line (they override `.env`).

### 2. Build & Start

```bash
npm run build
```

**macOS / Linux (bash, zsh):**

```bash
MCP_TRANSPORT=http MCP_HTTP_PORT=3000 npm start
```

**Windows PowerShell:**

```powershell
$env:MCP_TRANSPORT = "http"; $env:MCP_HTTP_PORT = "3000"; npm start
```

**Windows CMD:**

```bat
set MCP_TRANSPORT=http
set MCP_HTTP_PORT=3000
npm start
```

**Development (hot reload, no build needed):**

```powershell
$env:MCP_TRANSPORT = "http"; npm run dev
```

Expected output:

```
MCP Server running on http://localhost:3000/mcp
```

### 3. Verify the Server

**Option A — MCP Inspector (recommended):**

```bash
npx @modelcontextprotocol/inspector
```

In the Inspector UI choose **Transport Type: Streamable HTTP**, URL `http://localhost:3000/mcp`, click **Connect**, then **List Tools**.

**Option B — curl:**

Streamable HTTP requires the `Accept` header to include both `application/json` and `text/event-stream` (otherwise the server answers `406 Not Acceptable`).

```bash
# 1) Initialize — note the "mcp-session-id" response header
curl -i -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'

# 2) Confirm initialization
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "mcp-session-id: <SESSION_ID>" \
  -d '{"jsonrpc":"2.0","method":"notifications/initialized"}'

# 3) List tools
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "mcp-session-id: <SESSION_ID>" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# 4) Call a tool
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "mcp-session-id: <SESSION_ID>" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_databases","arguments":{}}}'
```

> On Windows use `curl.exe` (not the PowerShell `curl` alias) and escape the JSON quotes, or use Postman / MCP Inspector instead.

### HTTP Sessions

The server supports **multiple concurrent stateful sessions** (`POST`, `GET`, and `DELETE` on `/mcp`), creating an isolated transport and server instance per `mcp-session-id`. If a client sends an unknown or expired `mcp-session-id` (for example after a server restart), the server returns HTTP `404` (`Session not found`) so the client can re-initialize cleanly.

Sessions that receive no requests for `MCP_SESSION_IDLE_TIMEOUT_MS` (default 30 minutes) are closed automatically; set it to `0` to keep sessions until the client sends `DELETE /mcp`.

On startup in HTTP mode the server runs `SELECT 1` against the configured database and exits with a diagnostic hint if the connection fails. In stdio mode the same check only logs a warning, and the connection is retried on the next tool call.

### HTTP Security Notes

- By default (when `MCP_HTTP_HOST` is unset) the server binds to **`127.0.0.1` only**, so it is reachable from this machine or through a local reverse proxy (IIS ARR, Nginx, Caddy, Cloudflare Tunnel).
- To accept remote connections, set `MCP_HTTP_HOST=0.0.0.0` (or a specific interface address). The server then **refuses to start unless `MCP_API_KEY` is set**. If access is already restricted elsewhere (firewall, VPN, authenticating proxy), you can override this with `MCP_ALLOW_UNAUTHENTICATED=true`. Without authentication, anyone who can reach the port can call every tool with the configured `DB_USER`.
- Set `MCP_API_KEY` to enable built-in authentication (`Authorization: Bearer <key>` or `X-API-Key: <key>`). Unauthenticated requests to `/mcp` receive HTTP `401`.
- The server validates the `Host` header (DNS rebinding protection, as the MCP specification requires for local servers). When bound to loopback, only `localhost`, `127.0.0.1` and `[::1]` are accepted. Behind a reverse proxy that forwards the public host name (IIS ARR does this by default), list that name in `MCP_HTTP_ALLOWED_HOSTS`, e.g. `MCP_HTTP_ALLOWED_HOSTS=mcp.example.com`; otherwise requests get HTTP `403`.
- Put the server behind a reverse proxy with **HTTPS** if exposed beyond localhost, and always use a least-privilege read-only SQL login for `DB_USER`.

---

## Integration with AI Tools (HTTP)

Start the server first (`MCP_TRANSPORT=http npm start`), then point your AI tool at the URL. Replace `localhost:3000` with your host/port if the server runs elsewhere. Database credentials stay in the server's `.env` — **no DB secrets are needed in the client config**.

### GitHub Copilot (VS Code)

`.vscode/mcp.json`:

```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "http",
      "url": "http://localhost:3000/mcp"
    }
  }
}
```

Or run **MCP: Add Server…** from the Command Palette → **HTTP** → paste the URL.

### Cursor

`.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "sql-server-mcp": {
      "url": "http://localhost:3000/mcp"
    }
  }
}
```

### Cline (VS Code Extension)

Open Cline → **MCP Servers** → **Remote Servers** (or **Configure MCP Servers** to edit `cline_mcp_settings.json`):

```json
{
  "mcpServers": {
    "sql-server-mcp": {
      "type": "streamableHttp",
      "url": "http://localhost:3000/mcp",
      "disabled": false
    }
  }
}
```

### Claude Code (CLI)

```bash
claude mcp add --transport http sql-server-mcp http://localhost:3000/mcp

# Verify
claude mcp list
```

Or in `.mcp.json` at the project root:

```json
{
  "mcpServers": {
    "sql-server-mcp": {
      "type": "http",
      "url": "http://localhost:3000/mcp"
    }
  }
}
```

### Claude Desktop

`claude_desktop_config.json` only launches local (stdio) servers, so bridge to HTTP with [`mcp-remote`](https://www.npmjs.com/package/mcp-remote):

```json
{
  "mcpServers": {
    "sql-server-mcp": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:3000/mcp"]
    }
  }
}
```

> For a non-localhost `http://` URL add `"--allow-http"` to `args`. Prefer HTTPS for remote servers.

### Windsurf

`~/.codeium/windsurf/mcp_config.json`:

```json
{
  "mcpServers": {
    "sql-server-mcp": {
      "serverUrl": "http://localhost:3000/mcp"
    }
  }
}
```

### Google Antigravity

Agent panel → **…** → **MCP Servers** → **Manage MCP Servers** → **View raw config** (`mcp_config.json`):

```json
{
  "mcpServers": {
    "sql-server-mcp": {
      "serverUrl": "http://localhost:3000/mcp"
    }
  }
}
```

### Gemini CLI

`~/.gemini/settings.json` (or `.gemini/settings.json` in the project):

```json
{
  "mcpServers": {
    "sql-server-mcp": {
      "httpUrl": "http://localhost:3000/mcp"
    }
  }
}
```

### Other Clients / Custom Code

Any MCP client that supports **Streamable HTTP** can connect using the URL above. For SDK usage, raw JSON-RPC examples (JavaScript, Python, Go) and troubleshooting, see [docs/HTTP-MODE-GUIDE.md](docs/HTTP-MODE-GUIDE.md).

### Adding Authentication Headers

If you put the server behind a reverse proxy that requires a token, most clients accept a `headers` object next to `url`, e.g.:

```json
{
  "mcpServers": {
    "sql-server-mcp": {
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer <YOUR_TOKEN>" }
    }
  }
}
```

(`mcp-remote` uses `--header "Authorization: Bearer <TOKEN>"` instead.)

---

## Integration with AI Tools (stdio)

### GitHub Copilot (VS Code)

Create `.vscode/mcp.json` in your project:

```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/sql-server-mcp/dist/index.js"],
      "env": {
        "DB_SERVER": "localhost",
        "DB_DATABASE": "MyDatabase",
        "DB_USER": "readonly_user",
        "DB_PASSWORD": "${input:dbPassword}"
      }
    }
  }
}
```

> VS Code will securely prompt for the password at runtime via `${input:dbPassword}`.

### Cursor

Create `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "sql-server-mcp": {
      "command": "node",
      "args": ["/path/to/sql-server-mcp/dist/index.js"],
      "env": {
        "DB_SERVER": "localhost",
        "DB_DATABASE": "MyDatabase",
        "DB_USER": "readonly_user",
        "DB_PASSWORD": "your_password"
      }
    }
  }
}
```

### Cline (VS Code Extension)

1. Open Cline settings in VS Code
2. Go to **MCP Servers** → **Add Server**
3. Select **Command (stdio)**
4. Enter:
   - **Command:** `node`
   - **Args:** `/path/to/sql-server-mcp/dist/index.js`
   - **Env:** `DB_SERVER=localhost`, `DB_DATABASE=MyDatabase`, `DB_USER=readonly_user`, `DB_PASSWORD=your_password`

### Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%AppData%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "sql-server-mcp": {
      "command": "node",
      "args": ["/path/to/sql-server-mcp/dist/index.js"],
      "env": {
        "DB_SERVER": "localhost",
        "DB_DATABASE": "MyDatabase",
        "DB_USER": "readonly_user",
        "DB_PASSWORD": "your_password"
      }
    }
  }
}
```

### Claude Code (CLI)

```bash
claude --mcp-config ./mcp-config.json "Show me all tables in database"
```

Where `mcp-config.json` uses the same `mcpServers` format as Claude Desktop above.

---

## Configuration Reference

All settings are configured via environment variables (or `.env` file):

| Variable                   | Default     | Description                                                      |
| -------------------------- | ----------- | ---------------------------------------------------------------- |
| `DB_HOST`                  | `localhost` | SQL Server hostname or IP                                        |
| `DB_PORT`                  | `1433`      | SQL Server port                                                  |
| `DB_NAME`                  | `master`    | Default database                                                 |
| `DB_USER`                  | —           | SQL Server login username                                        |
| `DB_PASSWORD`              | —           | SQL Server login password                                        |
| `DB_ENCRYPT`               | `true`      | Enable TLS encryption                                            |
| `DB_TRUST_SERVER_CERT`     | `false`     | Trust self-signed certificates                                   |
| `MCP_TRANSPORT`            | `stdio`     | Transport mode: `stdio` or `http`                                |
| `MCP_HTTP_PORT`            | `3000`      | HTTP server port (when `MCP_TRANSPORT=http`); endpoint is `/mcp` |
| `MCP_HTTP_HOST`            | `127.0.0.1` | HTTP bind host; non-loopback values require `MCP_API_KEY`        |
| `MCP_API_KEY`              | — (disabled)| HTTP API key (`Authorization: Bearer` or `X-API-Key`)            |
| `MCP_ALLOW_UNAUTHENTICATED`| `false`     | Allow a non-loopback `MCP_HTTP_HOST` without `MCP_API_KEY`       |
| `MCP_HTTP_ALLOWED_HOSTS`   | —           | Comma-separated `Host` header names accepted in HTTP mode (DNS rebinding protection); defaults to loopback names when bound to loopback |
| `MCP_SESSION_IDLE_TIMEOUT_MS` | `1800000` | Close HTTP sessions idle this long (ms); `0` disables           |
| `DB_CONNECTION_TIMEOUT_MS` | `15000`     | SQL Server connection timeout in milliseconds                    |
| `QUERY_ROW_LIMIT`          | `100`       | Max rows returned per query (auto-injected)                      |
| `QUERY_TIMEOUT_MS`         | `30000`     | Query timeout in milliseconds                                    |
| `PAYLOAD_MAX_BYTES`        | `1048576`   | Max response payload size (1MB)                                  |
| `SCHEMA_CACHE_TTL_SECONDS` | `3600`      | How long schema metadata is cached                               |

---

## Security

This server is designed for **read-only** database access with multiple layers of protection:

1. **Database-level:** Uses a `db_datareader`-only account with `readOnlyIntent` connection flag
2. **Query validation:** AST-based parsing via `node-sql-parser` (with regex fallback for T-SQL edge cases)
3. **Keyword blocklist:** `INSERT`, `UPDATE`, `DELETE`, `DROP`, `EXEC`, `TRUNCATE`, `ALTER`, `CREATE`, `GRANT`, `REVOKE`, `MERGE` and more
4. **Multi-statement blocking:** Semicolons outside string literals are rejected
5. **Row limiting:** Automatic `TOP N` injection prevents memory exhaustion
6. **Payload truncation:** Responses exceeding 1MB are truncated with a warning
7. **Connection timeout:** 30-second hard timeout on all queries

**Administrative tools.** `backup_database`, `restore_database`, `create_database`, `disconnect_database_users` and `kill_database_sessions` change server state. They only work when `DB_USER` has the matching server permissions; with a `db_datareader`-only login they fail. Every tool carries [MCP tool annotations](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#tool-annotations): these five have `readOnlyHint: false` (all but `create_database` also `destructiveHint: true`), every other tool has `readOnlyHint: true`, so MCP clients can ask for confirmation before running them.

---

## Project Structure

```
sql-server-mcp/
├── src/
│   ├── index.ts                          # Server entry point, tool registration, transport
│   ├── config/database.ts                   # Connection pool, env vars
│   ├── tools/
│   │   ├── schemaTools.ts                 # list_databases, list_tables, describe_table, relationships, search
│   │   ├── schemaManagementTools.ts        # list_schemas
│   │   ├── queryTools.ts                  # execute_read_query
│   │   ├── tableStatisticsTools.ts          # get_table_statistics
│   │   ├── tableIndexTools.ts             # get_table_indexes
│   │   ├── tableAnalysisTools.ts          # analyze_table
│   │   ├── columnTools.ts                # get_column_distribution
│   │   ├── storedProcedureTools.ts          # list_stored_procedures
│   │   ├── exportTools.ts                 # export_table_data
│   │   ├── viewTools.ts                   # get_view_definition
│   │   ├── constraintTools.ts              # list_constraints
│   │   ├── serverInfoTools.ts             # get_server_info
│   │   ├── procedureDefinitionTools.ts     # get_procedure_definition
│   │   ├── userTools.ts                   # list_users, get_user_permissions
│   │   ├── dependencyTools.ts            # get_table_dependencies
│   │   ├── usageTools.ts                 # get_column_usage
│   │   ├── dataIntegrityTools.ts         # validate_data_integrity
│   │   ├── dataProfileTools.ts          # get_data_profile
│   │   ├── documentationTools.ts         # generate_schema_documentation
│   │   ├── apiDocumentationTools.ts     # generate_api_documentation
│   │   ├── migrationTools.ts            # create_migration_scripts
│   │   ├── schemaComparisonTools.ts     # compare_schemas
│   │   └── diagramTools.ts              # create_entity_relationship_diagram
│   ├── types/index.ts                     # Shared TypeScript interfaces
│   ├── utils/
│   │   ├── sqlValidator.ts                # AST + regex query validation, TOP injection
│   │   └── errorMapper.ts                 # SQL error code → AI-friendly messages
│   └── cache/schemaCache.ts              # In-memory TTL cache
├── tests/                                # Unit tests (vitest)
├── dist/                                 # Compiled output (npm run build)
├── .env.example                          # Environment variable template
└── package.json
```

---

## Development

```bash
# Install dependencies
npm install

# Run in dev mode (hot reload)
npm run dev

# Run tests
npm test

# Build for production
npm run build
```

---

## License

ISC
