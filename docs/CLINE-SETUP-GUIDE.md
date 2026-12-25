# 🤖 Cline Setup Guide - SQL Server MCP

Complete guide to configure SQL Server MCP with Cline (Claude for VS Code).

---

## 📋 What is Cline?

Cline is an AI coding assistant for VS Code powered by Claude. It supports MCP (Model Context Protocol) to extend its capabilities with custom tools.

---

## 🚀 Quick Start

### Step 1: Prerequisites

```bash
# Check Node.js version (v18+)
node --version

# Check TypeScript
npx tsc --version

# Check SQL Server is running
docker ps | grep sqlserver
```

### Step 2: Build MCP Server

```bash
# Navigate to MCP server directory
cd /Users/trannamlong/PROJECT/sql-server-mcp

# Build TypeScript
npm run build

# Verify dist/index.js exists
ls -la dist/index.js
```

### Step 3: Configure Cline

Create or edit `.vscode/mcp.json` in your project:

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

### Step 4: Restart VS Code

```bash
# Close and reopen VS Code
# Or use Command Palette: "Reload Window"
```

### Step 5: Use Cline

1. Open Cline in VS Code (Ctrl/Cmd + Shift + P → "Cline: Open Chat")
2. Type: "Test the SQL Server MCP connection"
3. Cline should call MCP tools and show results

---

## ⚙️ Configuration Details

### Understanding .vscode/mcp.json

```json
{
  "servers": {
    "sql-server-mcp": {              // Server identifier
      "type": "stdio",                // Transport type (stdio or http)
      "command": "node",              // Command to start MCP server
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

### Configuration Options:

#### Option 1: Using Workspace Relative Path (Default)

```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/dist/index.js"],
      "env": { /* credentials */ }
    }
  }
}
```

**When to use:**
- ✅ MCP server is in the same project
- ✅ Simple setup
- ✅ One project only

---

#### Option 2: Using Absolute Path (Multiple Projects)

```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["/Users/trannamlong/PROJECT/sql-server-mcp/dist/index.js"],
      "env": { /* credentials */ }
    }
  }
}
```

**When to use:**
- ✅ MCP server in different project
- ✅ Multiple projects share same MCP server
- ✅ Centralized MCP server location

---

#### Option 3: Using Environment Variables

```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["${env:MCP_SERVER_PATH}/dist/index.js"],
      "env": {
        "DB_HOST": "localhost",
        "DB_PORT": "1433",
        "DB_NAME": "${env:DB_NAME}",
        "DB_USER": "${env:DB_USER}",
        "DB_PASSWORD": "${env:DB_PASSWORD}",
        "DB_ENCRYPT": "false",
        "DB_TRUST_SERVER_CERT": "true"
      }
    }
  }
}
```

**When to use:**
- ✅ Team development
- ✅ Sensitive credentials
- ✅ Different environments (dev/staging/prod)

**Set environment variables:**
```bash
# macOS/Linux
export MCP_SERVER_PATH="/Users/trannamlong/PROJECT/sql-server-mcp"
export DB_NAME="NetCoreCleanArchitectureDb"
export DB_USER="sa"
export DB_PASSWORD="<your_password>"

# Windows PowerShell
$env:MCP_SERVER_PATH="C:\Users\trannamlong\PROJECT\sql-server-mcp"
$env:DB_NAME="NetCoreCleanArchitectureDb"
$env:DB_USER="sa"
$env:DB_PASSWORD="<your_password>"
```

---

## 🔌 Environment Variables

### Database Connection Variables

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

### MCP Server Variables

| Variable | Required | Default | Description |
|-----------|-----------|----------|-------------|
| `QUERY_TIMEOUT_MS` | No | 30000 | Query timeout in milliseconds |
| `MAX_QUERY_ROWS` | No | 1000 | Maximum rows to return |
| `CACHE_ENABLED` | No | true | Enable metadata caching |
| `CACHE_TTL_MS` | No | 300000 | Cache TTL in milliseconds (5 minutes) |

---

## 🎯 Multiple Projects Setup

### Scenario: Using Same MCP Server Across Projects

#### Step 1: Get MCP Server Path

```bash
cd /Users/trannamlong/PROJECT/sql-server-mcp
pwd
# Output: /Users/trannamlong/PROJECT/sql-server-mcp
```

#### Step 2: Configure Each Project

**Project A - .vscode/mcp.json:**
```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["/Users/trannamlong/PROJECT/sql-server-mcp/dist/index.js"],
      "env": {
        "DB_HOST": "localhost",
        "DB_PORT": "1433",
        "DB_NAME": "DatabaseA",
        "DB_USER": "sa",
        "DB_PASSWORD": "<your_password>",
        "DB_ENCRYPT": "false",
        "DB_TRUST_SERVER_CERT": "true"
      }
    }
  }
}
```

**Project B - .vscode/mcp.json:**
```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["/Users/trannamlong/PROJECT/sql-server-mcp/dist/index.js"],
      "env": {
        "DB_HOST": "localhost",
        "DB_PORT": "1433",
        "DB_NAME": "DatabaseB",
        "DB_USER": "sa",
        "DB_PASSWORD": "<your_password>",
        "DB_ENCRYPT": "false",
        "DB_TRUST_SERVER_CERT": "true"
      }
    }
  }
}
```

#### Step 3: Use in Cline

```bash
# In Project A
Open Cline → "List all databases from DatabaseA"

# In Project B
Open Cline → "List all databases from DatabaseB"
```

**Important:** Each project gets its own isolated MCP instance (see PROJECT-ISOLATION-GUIDE.md)

---

## 📊 Available MCP Tools in Cline

When properly configured, Cline will have access to these tools:

### 1. List Databases

**Prompt:** "List all databases"

**What it does:** Lists all user-accessible databases on SQL Server

---

### 2. List Tables

**Prompt:** "List all tables in the database"

**What it does:** Lists all tables and views in the database schema

**Variations:**
- "List all tables in dbo schema"
- "Show me all tables"
- "What tables are available?"

---

### 3. Describe Table

**Prompt:** "Describe the Users table"

**What it does:** Shows detailed structure of a table (columns, data types, constraints)

**Variations:**
- "Show me the structure of the Products table"
- "What columns does the Roles table have?"
- "Describe the schema of the Permissions table"

---

### 4. Get Table Relationships

**Prompt:** "Show me the relationships for the Users table"

**What it does:** Lists foreign key relationships and their target tables

**Variations:**
- "What foreign keys does the Products table have?"
- "Show relationships for the Users_Roles table"

---

### 5. Search Tables

**Prompt:** "Search for tables with 'Role' in the name"

**What it does:** Searches tables and columns by keyword

**Variations:**
- "Find tables containing 'User'"
- "Search for tables with keyword 'Product'"

---

### 6. Execute SQL Query

**Prompt:** "Execute: SELECT COUNT(*) FROM Users"

**What it does:** Executes a SQL SELECT query and returns results

**Variations:**
- "Run this query: SELECT * FROM Products LIMIT 5"
- "Execute: SELECT Username, Email FROM Users WHERE Username LIKE 'A%'"
- "Get the top 10 most recent orders: SELECT TOP 10 * FROM Orders ORDER BY CreatedAt DESC"

---

### 7. Clear Cache

**Prompt:** "Clear the SQL Server MCP cache"

**What it does:** Clears metadata cache to force fresh data from database

**When to use:**
- After modifying database schema
- When getting outdated table information

---

## 💡 Example Cline Conversations

### Example 1: Database Exploration

**User:** "I need to understand the database structure. What databases are available?"

**Cline:** [Calls `list_databases` tool] → Shows list of databases

**User:** "Show me all tables in the main database"

**Cline:** [Calls `list_tables` tool] → Shows list of tables

**User:** "Describe the Users table"

**Cline:** [Calls `describe_table` tool] → Shows Users table structure with columns, data types, constraints

**User:** "What relationships does the Users table have?"

**Cline:** [Calls `get_table_relationships` tool] → Shows foreign key relationships

---

### Example 2: Data Analysis

**User:** "How many users do we have?"

**Cline:** [Calls `execute_read_query` tool with "SELECT COUNT(*) as total FROM Users"] → Shows count

**User:** "Show me the top 5 users by creation date"

**Cline:** [Calls `execute_read_query` tool with "SELECT TOP 5 * FROM Users ORDER BY CreatedAt DESC"] → Shows results

**User:** "Count users by role"

**Cline:** [Calls `execute_read_query` tool with "SELECT r.Name, COUNT(ur.UserId) as UserCount FROM Roles r LEFT JOIN Users_Roles ur ON r.Id = ur.RoleId GROUP BY r.Name"] → Shows counts

---

### Example 3: Schema Search

**User:** "I need to find all tables related to permissions"

**Cline:** [Calls `search_tables` tool with keyword "Permission"] → Shows matching tables

**User:** "Describe the Permissions table"

**Cline:** [Calls `describe_table` tool] → Shows Permissions table structure

**User:** "What tables reference the Permissions table?"

**Cline:** [Calls `search_tables` tool and analyzes relationships] → Shows dependent tables

---

## 🔍 Troubleshooting Cline Integration

### Problem: Cline doesn't show MCP tools

**Symptoms:**
- Cline chat doesn't mention SQL Server MCP
- No database-related tools available
- "No MCP tools available" message

**Solutions:**

1. **Check .vscode/mcp.json exists:**
```bash
ls -la .vscode/mcp.json
```

2. **Verify JSON is valid:**
```bash
cat .vscode/mcp.json | python -m json.tool
```

3. **Check dist/index.js exists:**
```bash
ls -la dist/index.js
```

4. **Rebuild TypeScript:**
```bash
cd /Users/trannamlong/PROJECT/sql-server-mcp
npm run build
```

5. **Restart VS Code:**
```
File → Exit
# Or: Command Palette → "Reload Window"
```

6. **Restart Cline:**
```
Command Palette → "Cline: Reload"
```

---

### Problem: MCP server fails to start

**Symptoms:**
- "Failed to start MCP server" error
- "Command not found" error
- Cline shows connection error

**Solutions:**

1. **Check Node.js version:**
```bash
node --version
# Should be v18 or higher
```

2. **Verify TypeScript compilation:**
```bash
cd /Users/trannamlong/PROJECT/sql-server-mcp
npm run build
# Check for compilation errors
```

3. **Test MCP server manually:**
```bash
node dist/index.js
# Should show: "MCP Server running on stdio"
```

4. **Check path in .vscode/mcp.json:**
```bash
# If using ${workspaceFolder}
echo ${workspaceFolder}

# If using absolute path
ls -la /Users/trannamlong/PROJECT/sql-server-mcp/dist/index.js
```

---

### Problem: Database connection errors

**Symptoms:**
- "Login failed for user 'sa'"
- "Cannot connect to database"
- "Connection timeout"

**Solutions:**

1. **Check SQL Server is running:**
```bash
docker ps | grep sqlserver
# Container should be running
```

2. **Test connection manually:**
```bash
docker exec -it sqlserver sqlcmd -S localhost -U sa -P '<your_password>' -Q "SELECT @@VERSION"
```

3. **Verify credentials in .vscode/mcp.json:**
```bash
cat .vscode/mcp.json | grep -A 10 "env"
```
Check:
- `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`

4. **Check database exists:**
```bash
docker exec sqlserver sqlcmd -S localhost -U sa -P '<your_password>' -Q "SELECT name FROM sys.databases WHERE name = 'NetCoreCleanArchitectureDb'"
```

---

### Problem: Queries timeout

**Symptoms:**
- "Query timeout after 30000ms"
- Long-running queries fail

**Solutions:**

1. **Increase timeout:**
```json
{
  "env": {
    "QUERY_TIMEOUT_MS": "60000"
  }
}
```

2. **Optimize query:**
- Add indexes to tables
- Use WHERE clauses to filter data
- Limit results with TOP N

3. **Reduce row limit:**
```json
{
  "env": {
    "MAX_QUERY_ROWS": "500"
  }
}
```

---

## 🎓 Best Practices for Cline

### 1. Be Specific in Prompts

❌ Bad: "Show me data"

✅ Good: "List all users in the Users table"

✅ Better: "Show me the top 10 most recent users, sorted by creation date"

---

### 2. Use Natural Language

Cline understands natural language queries well:

✅ "Count users by role"
✅ "Find products with price greater than 100"
✅ "Show me users created in the last 7 days"
✅ "What are the most popular products?"

---

### 3. Iterate Gradually

Start simple, then add complexity:

1. **First:** "List all tables"
2. **Then:** "Describe the Users table"
3. **Then:** "Count users"
4. **Then:** "Count users by role"

---

### 4. Leverage Cline's Context

Cline remembers conversation context:

```
You: "Describe the Users table"
Cline: [Shows Users table structure]

You: "What tables are related to Users?"
Cline: [Shows relationships, knows we're talking about Users]

You: "Count users by role"
Cline: [Executes query, joins tables based on previous context]
```

---

### 5. Ask for Explanations

```
You: "Describe the Users table and explain the columns"
Cline: [Shows structure + explains each column]
```

---

## 🔒 Security Best Practices

### 1. Don't Commit Credentials

❌ Don't do this:
```json
{
  "env": {
    "DB_PASSWORD": "<your_password>"
  }
}
```

✅ Do this instead:
```json
{
  "env": {
    "DB_PASSWORD": "${env:DB_PASSWORD}"
  }
}
```

### 2. Add .vscode/mcp.json to .gitignore

```bash
echo ".vscode/mcp.json" >> .gitignore
```

### 3. Use Environment-Specific Configs

```bash
# .vscode/mcp.dev.json (for development)
{
  "env": {
    "DB_NAME": "DevDatabase",
    "DB_PASSWORD": "${env:DEV_DB_PASSWORD}"
  }
}

# .vscode/mcp.prod.json (for production)
{
  "env": {
    "DB_HOST": "prod-db.example.com",
    "DB_NAME": "ProdDatabase",
    "DB_PASSWORD": "${env:PROD_DB_PASSWORD}"
  }
}
```

---

## 📚 Advanced Cline Usage

### Custom Cline Commands

Create custom commands in Cline settings:

```json
{
  "cline.commands": [
    {
      "name": "List Databases",
      "prompt": "List all databases using SQL Server MCP"
    },
    {
      "name": "Describe Schema",
      "prompt": "Describe the database schema for SQL Server"
    },
    {
      "name": "Query Database",
      "prompt": "Execute this SQL query: {query}"
    }
  ]
}
```

---

## 📊 Cline vs Other AI Extensions

| Feature | Cline | GitHub Copilot | Claude Desktop |
|----------|---------|----------------|----------------|
| **MCP Support** | ✅ Excellent | ✅ Good | ✅ Excellent |
| **Natural Language** | ✅ Excellent | ✅ Good | ✅ Excellent |
| **Code Context** | ✅ Excellent | ✅ Good | ✅ Good |
| **Database Queries** | ✅ Excellent | ⚠️ Limited | ✅ Good |
| **Best For** | Development | Code completion | General use |

---

## 🎉 Summary

### Quick Setup:

```bash
# 1. Build MCP server
cd /Users/trannamlong/PROJECT/sql-server-mcp
npm run build

# 2. Configure .vscode/mcp.json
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
        "DB_PASSWORD": "<your_password>"
      }
    }
  }
}

# 3. Restart VS Code
# 4. Open Cline and ask: "List all databases"
```

### Key Points:

1. ✅ **Cline starts MCP automatically** - No manual start needed
2. ✅ **Each project gets isolated instance** - Cannot share across projects
3. ✅ **Use natural language** - Cline understands well
4. ✅ **Iterate gradually** - Start simple, add complexity
5. ✅ **Secure credentials** - Use environment variables

### Common Use Cases:

- ✅ Quick database queries
- ✅ Schema exploration
- ✅ Data analysis
- ✅ Code generation based on schema
- ✅ Learning new databases

---

**🎊 You're ready to use SQL Server MCP with Cline!**