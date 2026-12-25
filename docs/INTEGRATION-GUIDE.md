# 🔌 VS Code Extensions & AI Agents Integration Guide

Detailed guide on integrating SQL Server MCP with AI extensions in VS Code.

## 📋 Architecture & Mode Differentiation

### Mode 1: Stdio Mode (for AI Extensions)
```
VS Code Extension (Cline, Copilot, etc.)
    ↓ (via .vscode/mcp.json)
MCP Server (Stdio Transport)
    ↓ SQL queries
SQL Server Database
```

**Used for:**
- ✅ Cline
- ✅ GitHub Copilot
- ✅ Claude Desktop
- ✅ Cursor
- ✅ Any AI extension that supports MCP

---

### Mode 2: HTTP Mode (for Web/App Integration)
```
Your Web/Mobile Application
    ↓ (REST API calls)
REST Wrapper / MCP Server
    ↓ SQL queries
SQL Server Database
```

**Used for:**
- ✅ Web applications (React, Vue, Angular)
- ✅ Mobile apps (React Native, Flutter)
- ✅ Backend services (Node.js, Python, Go, etc.)
- ✅ Scripts & automation
- ❌ **NOT for VS Code AI extensions**

---

## 🎯 Important: HTTP Mode DOES NOT integrate with VS Code Extensions

### Why?

| Factor | Stdio Mode | HTTP Mode |
|---------|-------------|------------|
| **Protocol** | stdin/stdout | HTTP JSON-RPC |
| **VS Code Extensions** | ✅ Supported | ❌ Not supported |
| **Cline Integration** | ✅ Automatic | ❌ Not possible |
| **GitHub Copilot** | ✅ MCP supported | ❌ Stdio only |
| **Architecture** | AI Extension ↔ MCP Server | Web App ↔ MCP Server |

### Conclusion:

🚫 **HTTP Mode CANNOT be used with VS Code AI extensions**
- AI extensions (Cline, Copilot, etc.) only read configuration from `.vscode/mcp.json`
- They only start MCP server with stdio transport
- There's no way for AI extensions to call HTTP endpoint of MCP server

✅ **To integrate with VS Code AI extensions, you MUST use Stdio Mode**

---

## ✅ How to Integrate with VS Code AI Extensions

### Step 1: Configure MCP Server (Stdio Mode)

Copy `.vscode/mcp.example.json` to `.vscode/mcp.json` (git-ignored, because it holds credentials) and fill in your connection. VS Code prompts for the password through `inputs`. A filled-in file looks like this:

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

### Step 2: Build TypeScript

```bash
npm run build
```

### Step 3: Use with AI Extension

#### With Cline:
1. Open Cline in VS Code
2. Ask questions about the database
3. Cline automatically connects to MCP server
4. **Nothing else needed!**

#### With GitHub Copilot:
1. Install GitHub Copilot extension
2. Configure `.vscode/mcp.json` similarly
3. Use Copilot Chat
4. Copilot automatically discovers MCP tools

#### With Claude Desktop:
1. Configure `claude_desktop_config.json`
2. Add MCP server to config
3. Use Claude Desktop
4. Claude automatically connects

### Step 4: Verify Operation

```bash
# In Cline, ask:
"List all databases"

# Result:
# ✅ Cline will call MCP tool list_databases
# ✅ MCP server queries SQL Server
# ✅ Cline displays results
```

---

## 🔄 When to Use HTTP Mode?

### HTTP Mode is Used for:

✅ **Web Applications:**
- React, Vue, Angular apps
- Single Page Applications (SPAs)

✅ **Mobile Applications:**
- React Native
- Flutter
- Native Android/iOS

✅ **Backend Services:**
- Node.js API servers
- Python FastAPI/Django
- Go services

✅ **Automation & Scripts:**
- Shell scripts
- CI/CD pipelines
- Data processing jobs

✅ **Third-party Integrations:**
- Business intelligence tools
- Data visualization platforms
- Custom dashboards

---

## 📋 Detailed Comparison

| Feature | Stdio Mode (AI Extensions) | HTTP Mode (Web/Apps) |
|----------|---------------------------|----------------------|
| **Protocol** | stdin/stdout | HTTP JSON-RPC |
| **AI Extensions** | ✅ Cline, Copilot, etc. | ❌ Not supported |
| **Web Apps** | ❌ Not possible | ✅ REST API |
| **Mobile Apps** | ❌ Not possible | ✅ REST API |
| **Setup Difficulty** | ⭐ Easy (1 config file) | ⭐⭐ Medium (start server) |
| **Scalability** | Medium | High (load balancing) |
| **Network Access** | Local only | Remote possible |
| **Session Management** | Auto | Manual/Custom |
| **Authentication** | Not needed | Recommended |

---

## 🎯 Decision: Which Mode to Use?

### Use Stdio Mode if:

✅ You use VS Code AI extensions (Cline, Copilot, Claude Desktop)
✅ You only need to query database from AI assistant
✅ Local development
✅ No need for web/mobile integration

**How to use:**
```bash
# 1. Build
npm run build

# 2. Configure .vscode/mcp.json (already set up)

# 3. Open AI extension and use
# Example: Open Cline → ask questions
```

---

### Use HTTP Mode if:

✅ You want to build web app accessing database
✅ You want to build mobile app accessing database
✅ You have backend service needing database queries
✅ You want remote access
✅ You need load balancing/scalability

**How to use:**
```bash
# 1. Build
npm run build

# 2. Start MCP server in HTTP mode
MCP_TRANSPORT=http node dist/index.js

# 3. Call API from your app
curl http://localhost:3000/mcp
```

---

## 🔌 Integration Details for Each AI Extension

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

**Usage:**
```
In Cline chat:
"List all users in the database"
"Count the number of products"
"Describe the structure of Roles table"
```

---

### 2. GitHub Copilot Chat

**Configuration:**
GitHub Copilot supports MCP protocol. Configure similarly:

```json
// .vscode/mcp.json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/dist/index.js"],
      "env": { /* database credentials */ }
    }
  }
}
```

**Usage:**
```
In GitHub Copilot Chat:
"@github How many users are in the database?"
"@github List permissions of Admin role"
```

---

### 3. Claude Desktop

**Configuration:**
```json
// ~/Library/Application Support/Claude/claude_desktop_config.json (macOS)
// %APPDATA%/Claude/claude_desktop_config.json (Windows)

{
  "mcpServers": {
    "sql-server-mcp": {
      "command": "node",
      "args": ["/path/to/sql-server-mcp/dist/index.js"],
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
      "args": ["/path/to/sql-server-mcp/dist/index.js"],
      "env": { /* database credentials */ }
    }
  }
}
```

---

## 🚀 Complete Workflow

### Workflow 1: Development with AI Assistant (Stdio Mode)

```
1. Developer opens VS Code with AI extension
2. Developer asks database questions in AI chat
3. AI extension automatically:
   - Starts MCP server (stdio mode)
   - Calls MCP tools
   - Receives results from database
   - Displays results to developer
4. Developer views results and continues coding
```

---

### Workflow 2: Production Web App (HTTP Mode)

```
1. Developer builds web app (React, Vue, etc.)
2. Web app calls REST API
3. REST wrapper/MCP server handles:
   - Validates SQL query
   - Executes query on database
   - Returns results
4. Web app displays data to users
```

---

## 📊 Both Modes Simultaneously?

**Yes, you can run both modes:**

### Scenario: Development + Production

**Development (Stdio Mode):**
```bash
# AI assistant queries database via Cline
# Cline reads .vscode/mcp.json
# MCP server runs in stdio mode
```

**Production (HTTP Mode):**
```bash
# Web app queries database via REST API
# MCP server runs in HTTP mode
# Web app calls REST endpoints
```

**How to run both:**

```bash
# Terminal 1: MCP server for AI extensions (stdio mode)
# Automatically started by AI extension when needed

# Terminal 2: MCP server for web app (HTTP mode)
MCP_TRANSPORT=http MCP_HTTP_PORT=3001 node dist/index.js
```

---

## 🔍 Troubleshooting: VS Code Extensions

### Cline doesn't detect MCP server?

**Problem:** Cline doesn't see SQL Server MCP tools

**Solution:**
```bash
# 1. Check .vscode/mcp.json exists
ls -la .vscode/mcp.json

# 2. Check dist/index.js exists
ls -la dist/index.js

# 3. Build again
npm run build

# 4. Restart VS Code
# 5. Reload Cline extension
```

---

### GitHub Copilot not working?

**Problem:** Copilot Chat cannot access database

**Solution:**
```bash
# 1. Check Copilot version
# Requires: Copilot Chat v1.0+ with MCP support

# 2. Confirm MCP server running
node dist/index.js

# 3. Check .vscode/mcp.json format
cat .vscode/mcp.json

# 4. Restart VS Code
```

---

## 💡 Best Practices

### For AI Extensions (Stdio Mode):

1. ✅ Always build TypeScript before using
2. ✅ Check .vscode/mcp.json format
3. ✅ Ensure SQL Server is running
4. ✅ Test with simple query first
5. ✅ Use meaningful table/column names

### For Web Apps (HTTP Mode):

1. ✅ Add authentication middleware
2. ✅ Implement rate limiting
3. ✅ Use HTTPS in production
4. ✅ Cache frequently accessed data
5. ✅ Monitor query performance

---

## 📚 Related Documentation

| Documentation | Description |
|---------------|-------------|
| [START-GUIDE.md](START-GUIDE.md) | Quick start guide |
| [HTTP-MODE-GUIDE.md](HTTP-MODE-GUIDE.md) | HTTP mode details |
| [REST-WRAPPER-README.md](REST-WRAPPER-README.md) | REST wrapper guide |
| [example-integration.js](example-integration.js) | Code examples |

---

## 🎉 Summary

### To integrate with VS Code AI Extensions:

1. ✅ Use **Stdio Mode** (not HTTP Mode)
2. ✅ Configure `.vscode/mcp.json` (already set up)
3. ✅ Build TypeScript: `npm run build`
4. ✅ Open AI extension (Cline, Copilot, etc.)
5. ✅ Ask database questions

### HTTP Mode is Used for:

1. ✅ Web applications
2. ✅ Mobile applications
3. ✅ Backend services
4. ✅ Custom integrations
5. ✅ Remote access

### Key Point:

🚫 **HTTP Mode CANNOT integrate with VS Code AI extensions**
✅ **Only Stdio Mode supports AI extensions**

---

**To use with VS Code AI extensions: Nothing else needed! Already configured!** 🎊