# MCP Server Implementation Blueprint: MS SQL Server (Node.js)

## 1. Project Context & Architecture
**Objective:** Build an Enterprise-grade Model Context Protocol (MCP) Server in Node.js/TypeScript to bridge AI Assistants with an MS SQL Server database.

**Tech Stack:**
* Runtime: Node.js
* Language: TypeScript
* Database Driver: `mssql` (tedious)
* Core Library: `@modelcontextprotocol/sdk`
* SQL Validation: `node-sql-parser` (AST-based query analysis)
* Schema Cache: `node-cache`
* Config: `dotenv`, `zod`

**Transport Layer:** The MCP server MUST support both:
* `stdio` transport — primary mode, used by **GitHub Copilot (VS Code)**, **Cline**, **Claude Code**, **Cursor**, and **Claude Desktop**.
* `HTTP/SSE` transport — for remote or web-based AI client integration.

The transport mode is selected via the `MCP_TRANSPORT` environment variable (`stdio` | `http`). Default is `stdio`.

**Compatibility Target:** The server MUST be immediately usable (zero code changes) with:
| AI Tool | Transport | Config File |
|---|---|---|
| GitHub Copilot (VS Code) | stdio | `.vscode/mcp.json` |
| Cursor | stdio | `.cursor/mcp.json` |
| Cline (VS Code extension) | stdio | Cline MCP Settings UI |
| Claude Desktop | stdio | `claude_desktop_config.json` |
| Claude Code (CLI) | stdio | `~/.claude.json` or `--mcp-config` flag |
| Any HTTP-capable client | HTTP/SSE | ENV vars only |

**Primary Directive:** The server MUST prioritize database security, context-window optimization, and AI-friendly error handling.

## 2. Security & Guardrails (STRICT REQUIREMENTS)
AI Agents MUST adhere to the following security constraints when generating code:

* **Read-Only Enforcement:** The database connection MUST be configured using a restricted `db_datareader` account. No `INSERT`, `UPDATE`, `DELETE`, or `DROP` commands are allowed in this initial build. For AlwaysOn Availability Group environments, additionally set `options.readOnlyIntent: true` in the `mssql` connection config.

* **SQL Injection Prevention:** All dynamic inputs MUST use parameterized queries (`request.input('param', value)` in `mssql`). Never concatenate strings for user inputs.

* **Multi-Statement Injection Blocking:** The `sqlValidator` MUST:
  1. Parse the query using `node-sql-parser` (AST-based) — do not rely solely on regex.
  2. Reject any query containing semicolons (`;`) that introduce a second statement.
  3. Blocklist destructive keywords: `DROP`, `INSERT`, `UPDATE`, `DELETE`, `EXEC`, `EXECUTE`, `TRUNCATE`, `ALTER`, `CREATE`, `GRANT`, `REVOKE`, `MERGE`.
  4. Only permit queries where the root AST node is `SELECT` or `WITH` (CTE resolving to SELECT).

* **Query Boundaries:**
  * Before injecting `TOP N`, parse the query to check if it already contains a `TOP` clause or `OFFSET…FETCH NEXT` pagination. Only inject the limit if neither is present, to avoid syntax errors.
  * Default row limit: `TOP 100`.
  * Enforce a hard `requestTimeout` of 30 seconds in the database connection configuration.

* **Payload Pruning:** If a tool's JSON response exceeds 1MB, truncate the result set and append a warning message: *"Result truncated due to size limits. Please refine your query."*

## 3. Implementation Phases

### Phase 1: Foundation (Core Tools)
Implement the base MCP server with the following mandatory tools:

1. `list_databases`:
   * **Behavior:** Returns a list of all user-accessible databases on the SQL Server instance (excludes `master`, `tempdb`, `model`, `msdb`).
   * **Use case:** Allows the AI to discover the available databases before selecting one to explore.

2. `list_tables`:
   * **Input:** `schema` (string, optional, default: `dbo`).
   * **Behavior:** Returns all tables and views in the specified schema of the current database. Filters out system tables and schemas (`sys`, `INFORMATION_SCHEMA`).
   * **Optimization:** Returns `TABLE_SCHEMA`, `TABLE_NAME`, `TABLE_TYPE` so the AI understands schema boundaries.

3. `describe_table`:
   * **Input:** `tableName` (string), `schema` (string, optional, default: `dbo`).
   * **Behavior:** Queries `INFORMATION_SCHEMA.COLUMNS` to return column names, data types, nullability, and primary key indicators.

4. `get_table_relationships`:
   * **Input:** `tableName` (string), `schema` (string, optional, default: `dbo`).
   * **Behavior:** Queries `sys.foreign_keys` and `sys.foreign_key_columns` to return all FK relationships (parent table → referenced table, column mappings). Guides the AI on how to `JOIN` tables correctly.

5. `execute_read_query`:
   * **Input:** `sqlQuery` (string).
   * **Behavior:** Executes a raw T-SQL `SELECT` or CTE query after validation by `sqlValidator`. MUST use the AST-based multi-statement injection check defined in Section 2 before executing.

### Phase 2: AI Context Optimization (Semantic Layer)
Enhance the tools to provide richer context to the LLM:

1. **Extended Properties Integration:** Update `describe_table` to also query `sys.extended_properties` for `MS_Description`. The tool MUST return the business-logic description for both tables and columns so the AI understands domain intent behind the schema.

2. **Collaborative Error Handling:** Implement `errorMapper.ts` to catch `mssql` runtime errors and return structured JSON instead of raw stack traces:
   * `Msg 207` (invalid column name) → suggest checking `describe_table` output.
   * `Msg 208` (object not found) → suggest checking `list_tables` output.
   * `Msg 8134` (divide by zero), `Msg 245` (conversion failed) → explain the data issue so the AI can add appropriate guards.
   * All errors MUST include: `{ errorCode, message, suggestion, originalQuery }`.

3. **Schema Search:** Add a `search_tables` tool that accepts a keyword and searches table/column names and `MS_Description` extended properties. Helps the AI locate relevant tables without iterating the full schema.

### Phase 3: Performance & Scalability

1. **Connection Pool Configuration:** Configure `mssql` pool explicitly in `database.ts`:
   ```ts
   pool: {
     min: 2,
     max: 10,
     idleTimeoutMillis: 30000,
     acquireTimeoutMillis: 15000,
   }
   ```
   Failure to configure this can cause connection leaks or bottlenecks under concurrent AI requests.

2. **Metadata Caching:** Implement an in-memory cache using `node-cache` for `list_databases`, `list_tables`, and `describe_table` with a TTL of 1 hour to reduce redundant queries to SQL Server system catalogs. Cache keys MUST be scoped by `database + schema + tableName` to prevent cross-database cache collisions.

3. **Data Type Serialization:** Ensure special MS SQL data types are safely serialized to standard JSON strings before returning:
   * `datetimeoffset` → ISO 8601 string
   * `geography`, `geometry`, `hierarchyid` → `.toString()` or WKT format
   * `Buffer` (binary, varbinary) → hex string with `0x` prefix
   * `NVARCHAR` / `NCHAR` → verified UTF-8 passthrough to support Vietnamese and Unicode characters

## 4. Expected Directory Structure
```text
sql-server-mcp/
├── src/
│   ├── index.ts                  # MCP Server init, transport selection, tool registration
│   ├── config/
│   │   └── database.ts           # mssql connection pool, env vars, pool config
│   ├── tools/
│   │   ├── schemaTools.ts        # list_databases, list_tables, describe_table, get_table_relationships, search_tables
│   │   └── queryTools.ts         # execute_read_query
│   ├── types/
│   │   └── index.ts              # Shared TypeScript interfaces: ToolResult, QueryResult, ErrorResponse, ColumnInfo, etc.
│   ├── utils/
│   │   ├── sqlValidator.ts       # AST-based read-only validation, multi-statement blocking, TOP injection
│   │   └── errorMapper.ts        # Maps SQL error codes to structured AI-friendly responses
│   └── cache/
│       └── schemaCache.ts        # node-cache wrapper, scoped cache keys
├── tests/
│   ├── sqlValidator.test.ts      # Unit tests: valid SELECT, CTE, multi-statement injection, blocklisted keywords
│   ├── errorMapper.test.ts       # Unit tests: Msg 207, Msg 208 mapping
│   └── schemaTools.test.ts       # Integration tests (requires a test DB connection)
├── .env.example                  # Documents all required env variables
├── .env                          # Local config (gitignored)
├── tsconfig.json
├── package.json
└── README.md
```

### `.env.example` (Required Variables)
```dotenv
# SQL Server Connection
DB_SERVER=localhost
DB_PORT=1433
DB_DATABASE=MyDatabase
DB_USER=readonly_user
DB_PASSWORD=
DB_ENCRYPT=true
DB_TRUST_SERVER_CERT=false

# MCP Transport: 'stdio' (Claude Desktop) | 'http' (web clients)
MCP_TRANSPORT=stdio
MCP_HTTP_PORT=3000

# Query Safety
QUERY_ROW_LIMIT=100
QUERY_TIMEOUT_MS=30000
PAYLOAD_MAX_BYTES=1048576

# Cache
SCHEMA_CACHE_TTL_SECONDS=3600
```

## 5. Agent Instructions for Next Steps

**Phase 1 Sequence:**
1. Initialize TypeScript project: `npm init`, `tsconfig.json`, install dependencies:
   ```
   @modelcontextprotocol/sdk  mssql  dotenv  zod  node-cache  node-sql-parser
   @types/mssql  @types/node-cache  @types/node-sql-parser  tsx  vitest
   ```
2. Create `.env` from `.env.example` and configure connection.
3. Implement `src/types/index.ts` — define all shared interfaces before any tool code.
4. Implement `src/config/database.ts` with connection pool and strict timeout config.
5. Implement `src/utils/sqlValidator.ts` using `node-sql-parser` AST — include unit tests in `tests/sqlValidator.test.ts`.
6. Implement `src/utils/errorMapper.ts` with Msg code mappings.
7. Implement `src/tools/schemaTools.ts` — `list_databases`, `list_tables`, `describe_table`, `get_table_relationships`.
8. Implement `src/tools/queryTools.ts` — `execute_read_query` with TOP injection and payload pruning.
9. Wire all tools in `src/index.ts` with transport selection logic.
10. Smoke test in `stdio` mode with Claude Desktop or MCP Inspector.

## 6. AI Tool Integration Guide

The server is distributed as a compiled Node.js binary (`node dist/index.js`) invoked via `stdio`. No additional server process is required for local use.

### GitHub Copilot (VS Code)
Create `.vscode/mcp.json` in the project root:
```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/dist/index.js"],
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
> VS Code will prompt for `dbPassword` securely at runtime via the `${input:}` mechanism.

### Cursor
Create `.cursor/mcp.json` in the home directory or project root:
```json
{
  "mcpServers": {
    "sql-server-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/dist/index.js"],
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
In VS Code, open Cline settings → **MCP Servers** → **Add Server** → select **Command (stdio)** and enter:
```
command: node
args:    /absolute/path/to/dist/index.js
env:     DB_SERVER=localhost, DB_DATABASE=MyDatabase, ...
```

### Claude Desktop
Add to `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS):
```json
{
  "mcpServers": {
    "sql-server-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/dist/index.js"],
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
claude --mcp-config ./mcp-config.json "List all tables in the database"
```
Where `mcp-config.json` follows the same `mcpServers` schema as Claude Desktop above.

### npx (Zero-install)
To simplify distribution, the `package.json` MUST include a `bin` entry so the server can be run via `npx`:
```json
{
  "bin": {
    "sql-server-mcp": "./dist/index.js"
  }
}
```
This allows any tool to use `"command": "npx", "args": ["sql-server-mcp"]` without a prior installation step.
