# Stdio Mode Guide - SQL Server MCP

Complete guide on using SQL Server MCP Server in Stdio mode for AI extensions.

## 📋 What is Stdio Mode?

Stdio (Standard Input/Output) mode is the default way MCP servers communicate with AI extensions. Instead of using HTTP, the server communicates via standard input (stdin) and standard output (stdout).

### How it Works:

```
AI Extension (Cline, Copilot, etc.)
    ↓ (stdin/stdout via .vscode/mcp.json)
MCP Server (Stdio Transport)
    ↓ SQL queries
SQL Server Database
```

### Key Characteristics:

- ✅ **Default Mode** - Most AI extensions use stdio by default
- ✅ **Local Only** - Runs on your machine, not over network
- ✅ **Automatic** - AI extensions start the server automatically
- ✅ **Session-Based** - One session per AI conversation
- ✅ **Secure** - No network exposure needed

---

## 🎯 When to Use Stdio Mode?

### Use Stdio Mode if:

✅ You use VS Code AI extensions (Cline, GitHub Copilot, Claude Desktop)
✅ You need AI assistant to query your database
✅ You're developing locally
✅ You want the simplest setup
✅ You don't need remote access

### DON'T Use Stdio Mode if:

❌ You're building a web/mobile app
❌ You need remote database access
❌ You want to expose API to external services
❌ You need load balancing or scaling

*(For these cases, use HTTP Mode instead)*

---

## 🚀 Quick Start

### Step 1: Ensure Prerequisites

```bash
# Check Node.js version (v18+)
node --version

# Check TypeScript
npx tsc --version

# Check SQL Server is running
docker ps | grep sqlserver
```

### Step 2: Build TypeScript

```bash
npm run build
```

This compiles `src/index.ts` to `dist/index.js`

### Step 3: Configure MCP Server

File `.vscode/mcp.json` is already configured:

```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/dist/index.js"],
      "env": {
        "DB_HOST": "localhost",
        "DB_PORT": "1433",
        "DB_NAME": "NetCoreCleanArchitectureDb",
        "DB_USER": "sa",
        "DB_PASSWORD": "<your_password>",
        "DB_ENCRYPT": "false",
        "DB_TRUST_SERVER_CERT": "true",
        "DB_CONTAINER_NAME": "sqlserver"
      }
    }
  }
}
```

### Step 4: Use with AI Extension

#### With Cline:
1. Open VS Code
2. Open Cline extension
3. Ask database questions
4. Cline automatically starts MCP server

**Example prompts:**
```
"List all databases"
"How many users are there?"
"Describe the structure of the Users table"
"Show me the top 5 products"
"Count permissions by type"
```

#### With GitHub Copilot:
1. Install GitHub Copilot extension
2. Use Copilot Chat
3. Ask database questions with `@github`

**Example prompts:**
```
"@github List all tables in the database"
"@github How many roles are defined?"
```

#### With Claude Desktop:
1. Install Claude Desktop app
2. Configure `claude_desktop_config.json`
3. Use Claude Desktop
4. Ask database questions

**Example prompts:**
```
"What databases are available?"
"Show me the structure of the Products table"
```

---

## ⚙️ Configuration Details

### .vscode/mcp.json Explained

```json
{
  "servers": {
    "sql-server-mcp": {              // Server identifier
      "type": "stdio",                // Transport type (stdio or http)
      "command": "node",              // Command to start server
      "args": [                      // Command arguments
        "${workspaceFolder}/dist/index.js"
      ],
      "env": {                       // Environment variables
        "DB_HOST": "localhost",
        "DB_PORT": "1433",
        "DB_NAME": "NetCoreCleanArchitectureDb",
        "DB_USER": "sa",
        "DB_PASSWORD": "<your_password>",
        "DB_ENCRYPT": "false",
        "DB_TRUST_SERVER_CERT": "true",
        "DB_CONTAINER_NAME": "sqlserver"
      }
    }
  }
}
```

### Environment Variables

| Variable | Required | Default | Description |
|-----------|-----------|----------|-------------|
| `DB_HOST` | Yes | localhost | SQL Server host |
| `DB_PORT` | No | 1433 | SQL Server port |
| `DB_NAME` | Yes | master | Database name |
| `DB_USER` | Yes | — | SQL Server username |
| `DB_PASSWORD` | Yes | — | SQL Server password |
| `DB_ENCRYPT` | No | true | Enable TLS encryption |
| `DB_TRUST_SERVER_CERT` | No | false | Trust self-signed certificates |
| `DB_CONTAINER_NAME` | No | — | Docker container name |

### Custom Configuration

You can modify `.vscode/mcp.json` to use different databases:

```json
{
  "servers": {
    "production-db": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/dist/index.js"],
      "env": {
        "DB_HOST": "prod-db.example.com",
        "DB_PORT": "1433",
        "DB_NAME": "ProductionDB",
        "DB_USER": "prod_user",
        "DB_PASSWORD": "${env:DB_PASSWORD}",
        "DB_ENCRYPT": "true",
        "DB_TRUST_SERVER_CERT": "false"
      }
    }
  }
}
```

**Note:** Use `${env:VARIABLE_NAME}` to reference environment variables for sensitive data.

---

## 🔌 Integration with AI Extensions

### 1. Cline (Claude for VS Code)

**Configuration:**
```json
// .vscode/mcp.json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/dist/index.js"],
      "env": {
        "DB_HOST": "localhost",
        "DB_PORT": "1433",
        "DB_NAME": "NetCoreCleanArchitectureDb",
        "DB_USER": "sa",
        "DB_PASSWORD": "<your_password>",
        "DB_ENCRYPT": "false",
        "DB_TRUST_SERVER_CERT": "true"
      }
    }
  }
}
```

**Usage Examples:**
```
# Simple queries
"List all databases"
"How many tables are there?"
"Describe the Users table"

# Complex queries
"Show me users created in the last 7 days"
"Count products by category"
"List all permissions for the Admin role"

# Schema exploration
"What are the foreign key relationships in the Users table?"
"Search for tables containing 'Role' in their name"
```

---

### 2. GitHub Copilot Chat

**Configuration:**
Same as Cline, in `.vscode/mcp.json`

**Usage Examples:**
```
# Use @github to mention Copilot
"@github List all databases"
"@github Describe the structure of the Roles table"
"@github Count users by role"

# Combine with code generation
"@github Create a function that queries the Users table"
"@github Generate SQL to get top 10 products by price"
```

---

### 3. Claude Desktop

**Configuration:**
```json
// macOS: ~/Library/Application Support/Claude/claude_desktop_config.json
// Windows: %APPDATA%/Claude/claude_desktop_config.json

{
  "mcpServers": {
    "sql-server-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/sql-server-mcp/dist/index.js"],
      "env": {
        "DB_HOST": "localhost",
        "DB_PORT": "1433",
        "DB_NAME": "NetCoreCleanArchitectureDb",
        "DB_USER": "sa",
        "DB_PASSWORD": "<your_password>",
        "DB_ENCRYPT": "false",
        "DB_TRUST_SERVER_CERT": "true"
      }
    }
  }
}
```

**Usage Examples:**
```
"Show me all databases"
"What's the structure of the Products table?"
"How many users do we have?"
"List all roles and their permissions"
```

---

### 4. Cursor IDE

**Configuration:**
```json
// ~/.cursor/mcp.json

{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/sql-server-mcp/dist/index.js"],
      "env": {
        "DB_HOST": "localhost",
        "DB_PORT": "1433",
        "DB_NAME": "NetCoreCleanArchitectureDb",
        "DB_USER": "sa",
        "DB_PASSWORD": "<your_password>",
        "DB_ENCRYPT": "false",
        "DB_TRUST_SERVER_CERT": "true"
      }
    }
  }
}
```

---

## 📊 Available MCP Tools in Stdio Mode

The following tools are available when using stdio mode:

| Tool | Description | Example Usage |
|------|-------------|----------------|
| `list_databases` | List all databases | "List all databases" |
| `list_tables` | List tables in schema | "List all tables" |
| `describe_table` | Describe table structure | "Describe the Users table" |
| `get_table_relationships` | Get foreign key relationships | "Show relationships for Users table" |
| `search_tables` | Search tables/columns | "Search for tables with 'Role'" |
| `execute_read_query` | Execute SQL SELECT query | "SELECT * FROM Users LIMIT 10" |
| `clear_cache` | Clear metadata cache | "Clear the schema cache" |

---

## 🧪 Testing Stdio Mode

### Test with Cline

1. **Open VS Code**
2. **Open Cline extension**
3. **Type:** "Test the SQL Server MCP connection"
4. **Expected Response:** Cline should call `list_databases` tool and show results

### Test with curl (Manual)

```bash
# You can manually test stdio mode by piping input
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}' | node dist/index.js
```

### Verify Configuration

```bash
# Check if .vscode/mcp.json exists and is valid
cat .vscode/mcp.json

# Check if dist/index.js exists and is executable
ls -la dist/index.js

# Test SQL Server connection
docker exec sqlserver sqlcmd -S localhost -U sa -P '<your_password>' -Q "SELECT @@VERSION"
```

---

## 🔍 Troubleshooting

### Cline doesn't detect MCP server?

**Problem:** Cline doesn't see SQL Server MCP tools

**Solutions:**

1. **Check .vscode/mcp.json**
```bash
cat .vscode/mcp.json
```
Ensure:
- File exists in `.vscode/` directory
- JSON is valid (no syntax errors)
- Path to `dist/index.js` is correct

2. **Rebuild TypeScript**
```bash
npm run build
```

3. **Restart VS Code**
```bash
# Close and reopen VS Code
```

4. **Reload Cline Extension**
```
# Command Palette (Ctrl+Shift+P) → "Reload Window"
```

---

### MCP server fails to start?

**Problem:** AI extension shows error starting MCP server

**Solutions:**

1. **Check Node.js version**
```bash
node --version
# Should be v18 or higher
```

2. **Verify TypeScript compilation**
```bash
npm run build
# Check for compilation errors
```

3. **Check dist/index.js**
```bash
ls -la dist/index.js
# File should exist and not be empty
```

4. **Test manual startup**
```bash
node dist/index.js
# Should show: "MCP Server running on stdio"
```

---

### Database connection errors?

**Problem:** "Login failed for user" or "Cannot connect to database"

**Solutions:**

1. **Check SQL Server is running**
```bash
docker ps | grep sqlserver
# Container should be running
```

2. **Verify credentials in .vscode/mcp.json**
```bash
cat .vscode/mcp.json | grep -A 10 "env"
```
Check:
- `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` are correct

3. **Test connection manually**
```bash
docker exec -it sqlserver sqlcmd -S localhost -U sa -P '<your_password>' -Q "SELECT @@VERSION"
```

4. **Check database exists**
```bash
docker exec sqlserver sqlcmd -S localhost -U sa -P '<your_password>' -Q "SELECT name FROM sys.databases WHERE name = 'NetCoreCleanArchitectureDb'"
```

---

### Queries timeout?

**Problem:** "Query timeout after 30000ms"

**Solutions:**

1. **Optimize query**
- Add indexes to tables
- Use WHERE clauses to filter data
- Limit results with TOP N

2. **Increase timeout in environment**
```json
{
  "env": {
    "QUERY_TIMEOUT_MS": "60000"
  }
}
```

---

### Wrong data returned?

**Problem:** AI extension shows unexpected results

**Solutions:**

1. **Clear cache**
```
Ask AI: "Clear the SQL Server MCP cache"
```

2. **Verify database schema**
```
Ask AI: "Describe the [table_name] table"
```

3. **Check for multiple databases**
```
Ask AI: "List all databases"
```
Ensure you're querying the correct database.

---

## 💡 Best Practices

### 1. Security

✅ **Don't commit sensitive data**
- Keep `.vscode/mcp.json` out of version control
- Use environment variables for passwords: `"${env:DB_PASSWORD}"`

❌ **Never expose stdio over network**
- Stdio mode is for local use only
- Use HTTP mode for remote access

---

### 2. Performance

✅ **Use specific queries**
- Specify columns instead of `SELECT *`
- Use WHERE clauses
- Limit results with TOP

✅ **Leverage caching**
- Schema queries are cached
- Clear cache only when schema changes

---

### 3. Development Workflow

✅ **Iterative approach**
1. Start with simple queries
2. Gradually add complexity
3. Test each step with AI

✅ **Use AI for exploration**
- Ask AI to "describe" tables first
- Then ask specific questions
- Iterate based on results

---

### 4. Error Handling

✅ **Check connection first**
```bash
# Ask AI: "Test the database connection"
```

✅ **Validate queries**
```bash
# Ask AI: "Validate this SQL query: [your query]"
```

✅ **Use meaningful prompts**
- Be specific about what you want
- Provide context when needed
- Ask for explanations if uncertain

---

## 📚 Advanced Usage

### Multiple Database Connections

You can configure multiple MCP servers for different databases:

```json
{
  "servers": {
    "dev-db": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/dist/index.js"],
      "env": {
        "DB_NAME": "DevDatabase",
        "DB_USER": "dev_user",
        "DB_PASSWORD": "${env:DEV_DB_PASSWORD}"
      }
    },
    "prod-db": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/dist/index.js"],
      "env": {
        "DB_HOST": "prod-db.example.com",
        "DB_NAME": "ProdDatabase",
        "DB_USER": "prod_user",
        "DB_PASSWORD": "${env:PROD_DB_PASSWORD}"
      }
    }
  }
}
```

**Usage:**
```
"Query the development database for user count"
"Check production database for recent orders"
```

### Conditional Tool Access

Some AI extensions allow you to control which tools are available:

```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/dist/index.js"],
      "allowedTools": ["list_tables", "describe_table"]
    }
  }
}
```

---

## 🔄 Stdio vs HTTP Mode

| Feature | Stdio Mode | HTTP Mode |
|----------|-------------|-------------|
| **Protocol** | stdin/stdout | HTTP JSON-RPC |
| **AI Extensions** | ✅ Supported | ❌ Not supported |
| **Web Apps** | ❌ Not supported | ✅ Supported |
| **Network Access** | Local only | Remote possible |
| **Setup** | ⭐ Easy | ⭐⭐ Medium |
| **Scalability** | Session-based | Load balanced |
| **Use Case** | AI assistants | Web/mobile apps |

---

## 🎓 Learning Path

### Beginner
1. Read this guide
2. Configure `.vscode/mcp.json`
3. Start with simple queries in Cline
4. Explore database schema

### Intermediate
1. Use complex queries
2. Join multiple tables
3. Use search and filtering
4. Understand relationships

### Advanced
1. Multiple database configurations
2. Custom tool restrictions
3. Performance optimization
4. Security hardening

---

## 📖 Related Documentation

| Documentation | Purpose |
|---------------|-----------|
| [INTEGRATION-GUIDE.md](INTEGRATION-GUIDE.md) | VS Code extensions integration |
| [HTTP-MODE-GUIDE.md](HTTP-MODE-GUIDE.md) | HTTP mode for web apps |
| [REST-WRAPPER-README.md](REST-WRAPPER-README.md) | REST API wrapper |
| [START-GUIDE.md](START-GUIDE.md) | Quick start guide |
| [README.md](README.md) | Main project documentation |

---

## 🎉 Summary

### Key Points:

1. **Stdio Mode is Default** - Most AI extensions use it automatically
2. **Simple Configuration** - Just set up `.vscode/mcp.json`
3. **Local Only** - Runs on your machine, secure by design
4. **AI-Powered** - Perfect for database exploration with AI assistance
5. **Automatic** - AI extensions start/stop server as needed

### Getting Started:

1. ✅ Build TypeScript: `npm run build`
2. ✅ Configure `.vscode/mcp.json` (already set up)
3. ✅ Open AI extension (Cline, Copilot, etc.)
4. ✅ Ask database questions!

### Common Use Cases:

- ✅ Quick database queries during development
- ✅ Schema exploration with AI assistance
- ✅ Code generation based on database structure
- ✅ Data analysis and reporting
- ✅ Learning new databases

---

**🎊 Stdio Mode is the easiest way to get AI-assisted database access!**