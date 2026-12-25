# SQL Server MCP

An [MCP](https://modelcontextprotocol.io) server that gives AI assistants read-only access to Microsoft SQL
Server: explore schemas, run validated `SELECT` queries, profile data and generate documentation.
Works with any MCP client (Claude Code, Claude Desktop, GitHub Copilot, Cursor, Cline, Windsurf, Gemini CLI)
over stdio or Streamable HTTP.

## Features

- **49 built-in tools** for schema exploration, data analysis, documentation and administration.
- **Read-only by default.** `execute_read_query` accepts one `SELECT`/`WITH` statement only; every other
  tool runs fixed catalog queries. Writing tools are annotated so clients can ask before running them.
- **Bounded results.** `TOP N` is added when a query has none; large responses are truncated with a warning.
- **Actionable errors.** SQL Server errors come back with an error code and a suggested fix.
- **Two transports.** stdio for local clients; Streamable HTTP (`/mcp`) with API-key auth and Host
  validation for shared or remote use.
- **Unicode.** `NVARCHAR` data and identifiers pass through unchanged.

---

## Available Tools

### Database & Schema

| Tool             | Description                                                   |
| ---------------- | ------------------------------------------------------------- |
| `list_databases` | List all user-accessible databases on the SQL Server instance |
| `list_schemas`   | List all schemas in database with table and view counts       |
| `list_tables`    | List tables and views in a specific schema                    |

### Schema Exploration

| Tool                      | Description                                               |
| ------------------------- | --------------------------------------------------------- |
| `describe_table`          | Get column details: name, type, nullable, PK, description |
| `get_table_relationships` | Get foreign key mappings for a table (guides JOINs)       |
| `search_tables`           | Search tables/columns/descriptions by keyword             |
| `get_view_definition`     | Get SQL definition of a view along with referenced tables |
| `list_constraints`        | List all constraints (PK, FK, Unique, Check, Default) for a table |

### Data Analysis

| Tool                       | Description                                                                         |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `get_table_statistics`     | Get table statistics including row count, size, and timestamps                      |
| `get_table_indexes`        | Get all indexes for a table with column details                                     |
| `analyze_table`            | Analyze table data to get distribution statistics for each column                   |
| `get_column_distribution`  | Get detailed distribution statistics for a specific column with pattern recognition |
| `list_stored_procedures`   | List all stored procedures and functions with parameters                            |
| `get_procedure_definition` | Get full SQL definition of a stored procedure or function                           |

### Dependencies & Usage

| Tool                     | Description                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| `get_table_dependencies` | Get full dependency map for a table (what it depends on and what depends on it)                 |
| `get_column_usage`       | Get detailed usage information for a specific column (views, procedures, foreign keys, indexes) |

### Data Quality

| Tool                      | Description                                                                      |
| ------------------------- | -------------------------------------------------------------------------------- |
| `validate_data_integrity` | Validate data integrity: orphan rows under untrusted or disabled foreign keys, fully duplicated rows, NULL counts in nullable columns |
| `get_data_profile`        | Get comprehensive data profile for a table including quality metrics             |

### Documentation

| Tool                                 | Description                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------ |
| `generate_schema_documentation`      | Generate comprehensive schema documentation with tables, views, columns, and relationships |
| `create_entity_relationship_diagram` | Create entity relationship diagram in Mermaid, PlantUML, or DOT format                     |
| `generate_api_documentation`         | Generate REST API documentation from database schema with inferred endpoints and schemas   |

### Migration & Comparison

| Tool                       | Description                                                                  |
| -------------------------- | ---------------------------------------------------------------------------- |
| `create_migration_scripts` | Generate migration scripts for schema changes with up/down migrations        |
| `compare_schemas`          | Compare two schemas to identify differences in tables, views, and procedures |

### Server & System

| Tool              | Description                                                       |
| ----------------- | ----------------------------------------------------------------- |
| `get_server_info` | Get SQL Server information including version, edition, and status |

### Security & Users

| Tool                   | Description                                  |
| ---------------------- | -------------------------------------------- |
| `list_users`           | List all database users and their roles      |
| `get_user_permissions` | Get the permissions granted or denied to a user directly (not through roles) |

### Data Export & Query

| Tool                 | Description                                  |
| -------------------- | -------------------------------------------- |
| `execute_read_query` | Execute a validated read-only SELECT query   |
| `export_table_data`  | Export table data to JSON or CSV format      |
| `clear_cache`        | Clear the metadata cache to force fresh data |

### Database Management

| Tool                      | Description |
| ------------------------- | ----------- |
| `get_database_summary`    | Get comprehensive summary of a database including statistics, size, schemas, and last backup |
| `list_tables_all`         | List all tables across all databases or in a specific database |
| `search_across_databases` | Search for tables, columns, or procedures across all databases by keyword |

### Performance & Design Analysis

| Tool                           | Description |
| ------------------------------ | ----------- |
| `suggest_index_optimizations`  | Analyze and suggest index improvements including missing, unused, and fragmented indexes |
| `analyze_query_performance`    | Analyze query performance using execution statistics DMVs to find slow queries and bottlenecks |
| `detect_circular_dependencies` | Detect foreign key cycles: the tables of each cycle and the keys between them |
| `analyze_normalization_level`  | Analyze normalization level of tables using heuristic approach (1NF, 2NF, 3NF detection) |
| `analyze_schema_change_impact` | Analyze impact of schema changes by finding all dependent objects |

### Utilities

| Tool                            | Description |
| ------------------------------- | ----------- |
| `find_unused_stored_procedures` | Find stored procedures that are not executed recently or never executed |
| `list_triggers`                 | List all triggers in the database with details and dependencies |
| `audit_user_permissions`        | Audit user permissions for security analysis and compliance |

### Backup, Restore & Administration (writes)

Tools marked **(writes)** change server state, need elevated permissions and are annotated `readOnlyHint: false` (see [Security](#security)).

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

Requires Node.js 20 or later and a SQL Server login (a `db_datareader`-only login is recommended).

```bash
git clone https://github.com/az-coder-123/sql-server-mcp.git
cd sql-server-mcp
npm ci
npm run build
cp .env.example .env      # then set DB_HOST, DB_NAME, DB_USER, DB_PASSWORD
```

Register the server with your MCP client. Most clients accept this shape (the file name and top-level
key vary by client; see [docs/client-setup.md](docs/client-setup.md)):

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

Variables in `env` override `.env`. To run one shared server over HTTP instead, see
[docs/http-transport.md](docs/http-transport.md).

---

## Configuration

Set in the environment or in `.env` (template: [.env.example](.env.example)).

| Variable | Default | Description |
| --- | --- | --- |
| `DB_HOST` | `localhost` | SQL Server host name or IP |
| `DB_PORT` | `1433` | SQL Server port |
| `DB_NAME` | `master` | Database to connect to |
| `DB_USER` | — | SQL Server login |
| `DB_PASSWORD` | — | Password for `DB_USER` |
| `DB_ENCRYPT` | `false` | `true` enables TLS (required by Azure SQL) |
| `DB_TRUST_SERVER_CERT` | `false` | `true` accepts a self-signed server certificate |
| `DB_CONNECTION_TIMEOUT_MS` | `15000` | Connection timeout |
| `QUERY_TIMEOUT_MS` | `30000` | Timeout for every query |
| `QUERY_ROW_LIMIT` | `100` | `TOP N` added to `execute_read_query` when the query has no `TOP` or `OFFSET … FETCH` |
| `PAYLOAD_MAX_BYTES` | `1048576` | Larger query results are truncated with a warning |
| `SCHEMA_CACHE_TTL_SECONDS` | `3600` | Lifetime of cached schema metadata (`clear_cache` empties it) |
| `MCP_TRANSPORT` | `stdio` | `stdio` or `http` |
| `MCP_HTTP_HOST` | `127.0.0.1` | HTTP bind address; a non-loopback address requires `MCP_API_KEY` |
| `MCP_HTTP_PORT` | `3000` | HTTP port; the endpoint is `/mcp` |
| `MCP_API_KEY` | — | Required key: `Authorization: Bearer <key>` or `X-API-Key: <key>` |
| `MCP_ALLOW_UNAUTHENTICATED` | `false` | `true` allows a non-loopback bind without `MCP_API_KEY` |
| `MCP_HTTP_ALLOWED_HOSTS` | — | Extra `Host` header names to accept, comma-separated (e.g. the name behind a reverse proxy) |
| `MCP_SESSION_IDLE_TIMEOUT_MS` | `1800000` | Close HTTP sessions idle this long; `0` disables |

---

## Security

| Layer | Guarantee |
| --- | --- |
| Database login | Use a `db_datareader`-only login; connections also set `ApplicationIntent=ReadOnly`. This is the boundary that matters. |
| Query validation | `execute_read_query` checks the query with comments and string literals masked, so they cannot hide keywords. It rejects any `;` (an optional leading `USE [db];` aside), write and DDL keywords, `SELECT … INTO`, `EXEC`, `SET`/`DECLARE`, `OPENQUERY`/`OPENROWSET`, `WAITFOR` and `sp_`/`xp_` procedures, then requires a single `SELECT` or `WITH` ([src/utils/sqlValidator.ts](src/utils/sqlValidator.ts)). |
| Tool arguments | Values are bound as parameters; identifiers that cannot be bound are checked against the catalog and quoted ([src/utils/sqlQuote.ts](src/utils/sqlQuote.ts)). |
| Resource limits | Row limit, query timeout and payload limit above. |
| Writing tools | `backup_database`, `restore_database`, `create_database`, `disconnect_database_users` and `kill_database_sessions` are annotated `readOnlyHint: false` (all but `create_database` also `destructiveHint: true`). They fail without the matching server permissions. |
| HTTP | Binds to loopback by default; refuses a public bind without an API key; validates the `Host` header (DNS rebinding protection). Put TLS in front when exposed. |

---

## Documentation

| Read | For |
| --- | --- |
| [docs/README.md](docs/README.md) | Index: which guide answers which question |
| [docs/client-setup.md](docs/client-setup.md) | Configuring each MCP client; several databases or projects |
| [docs/http-transport.md](docs/http-transport.md) | Running over HTTP: auth, sessions, reverse proxy, testing with curl |
| [docs/database-restore.md](docs/database-restore.md) | Restoring a `.bak` into SQL Server in Docker |
| [docs/rest-wrapper.md](docs/rest-wrapper.md) | Optional plain-REST wrapper for applications that do not speak MCP |
| [AGENTS.md](AGENTS.md) | Contributor and AI-assistant rules, architecture and quality gates |

---

## Development

```bash
npm run dev               # run from source (tsx)
npm run typecheck
npm run test:coverage     # unit and protocol tests; no database needed
npm run build
npm run smoke:stdio       # starts dist/index.js and checks tools/list over stdio
```

The full gate and project rules are in [AGENTS.md](AGENTS.md#16-quality-gates). Changes go through a pull request to `main`.

## License

[MIT](LICENSE)
