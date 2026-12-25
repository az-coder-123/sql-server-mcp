# 🔐 Project Isolation Guide - SQL Server MCP

Understanding how MCP Server works across different VS Code projects and why you cannot share a running MCP instance.

---

## 📋 Understanding the Problem

### Your Scenario:
- ✅ MCP Server starts successfully in Project A
- ✅ You configured `.vscode/mcp.json` in Project B
- ❌ Project B cannot use the running MCP Server
- ❌ MCP Server cannot connect directly between projects

### Why This Happens:

**Stdio Mode Behavior:**
- Each AI extension (Cline, Copilot) starts a **NEW** MCP instance per session
- MCP Server does NOT run as a shared service
- There is NO network connection to a running MCP instance
- Each project gets its own isolated MCP instance

---

## 🎯 Key Concept: Stdio Mode Isolation

### How Stdio Mode Works:

```
Project A (opened in VS Code)
    ↓ User opens Cline
    ↓ Cline starts MCP server (Instance 1)
MCP Server Instance 1 ← Runs independently
    ↓ SQL queries
SQL Server

---

Project B (opened in VS Code)
    ↓ User opens Cline
    ↓ Cline starts MCP server (Instance 2) ← NEW INSTANCE
MCP Server Instance 2 ← Runs independently
    ↓ SQL queries
SQL Server
```

### Important Points:

1. ✅ **No Shared State** - Each instance is independent
2. ✅ **No Network** - No connection between instances
3. ✅ **Session-Based** - Instance dies when AI session ends
4. ✅ **Auto-Managed** - AI extensions handle lifecycle

---

## ❌ What You Cannot Do

### You CANNOT:
- ❌ Connect Project B to MCP Instance running in Project A
- ❌ Share a running MCP server across projects
- ❌ Have one MCP instance serving multiple AI sessions
- ❌ Access MCP Server directly via network in stdio mode

### Why:

**Stdio (Standard Input/Output):**
- Communication happens via stdin/stdout pipes
- These pipes are created between AI extension and MCP process
- No network socket is opened
- No way for other projects to connect

---

## ✅ What You CAN Do

### Solution 1: Each Project Has Its Own MCP Instance (Recommended)

Each project independently starts MCP server when needed.

#### How It Works:

```
Project A:
  → Opens Cline
  → Starts MCP Instance 1
  → Uses MCP tools
  → Closes Cline
  → MCP Instance 1 dies

Project B:
  → Opens Cline
  → Starts MCP Instance 2 (NEW)
  → Uses MCP tools
  → Closes Cline
  → MCP Instance 2 dies
```

#### Setup:

**Project A - .vscode/mcp.json:**
```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/sql-server-mcp/dist/index.js"],
      "env": {
        "DB_HOST": "localhost",
        "DB_PORT": "1433",
        "DB_NAME": "DatabaseA",
        "DB_USER": "sa",
        "DB_PASSWORD": "<your_password>"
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
      "args": ["/absolute/path/to/sql-server-mcp/dist/index.js"],
      "env": {
        "DB_HOST": "localhost",
        "DB_PORT": "1433",
        "DB_NAME": "DatabaseB",
        "DB_USER": "sa",
        "DB_PASSWORD": "<your_password>"
      }
    }
  }
}
```

#### Usage:

```bash
# In Project A, open Cline
# Ask: "List all databases"
# MCP Instance 1 starts, executes query, dies

# In Project B, open Cline
# Ask: "List all databases"
# MCP Instance 2 starts, executes query, dies
```

#### Benefits:
- ✅ **Isolated** - Each project has independent configuration
- ✅ **Flexible** - Can use different databases per project
- ✅ **Simple** - No shared state management
- ✅ **Automatic** - AI extensions handle everything

---

### Solution 2: Use HTTP Mode (For Web/Mobile Apps)

If you want a shared MCP instance that serves multiple applications, use HTTP Mode.

#### How It Works:

```
MCP Server (HTTP Mode)
    ↓ Runs continuously on port 3000
    ↓ Accepts HTTP requests
Web App A → HTTP Request → MCP Server → SQL Server
Web App B → HTTP Request → MCP Server → SQL Server
Mobile App → HTTP Request → MCP Server → SQL Server
```

#### Setup:

```bash
# Start MCP Server in HTTP mode
MCP_TRANSPORT=http node /absolute/path/to/sql-server-mcp/dist/index.js
```

MCP Server runs continuously on `http://localhost:3000/mcp`

#### Usage:

**From Web App (JavaScript):**
```javascript
const axios = require('axios');

// Web App A
const response = await axios.post('http://localhost:3000/mcp', {
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: {
    name: "execute_read_query",
    arguments: {
      sqlQuery: "SELECT * FROM Users LIMIT 10"
    }
  }
});
```

**From Mobile App (React Native):**
```javascript
fetch('http://localhost:3000/mcp', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: {
      name: "execute_read_query",
      arguments: {
        sqlQuery: "SELECT COUNT(*) FROM Products"
      }
    }
  })
});
```

#### Benefits:
- ✅ **Shared** - One instance serves multiple apps
- ✅ **Network** - Can access remotely
- ✅ **Scalable** - Can add load balancing
- ✅ **Persistent** - Server runs continuously

#### Limitations:
- ❌ **No AI Extensions** - Cline/Copilot don't support HTTP mode
- ❌ **Manual Management** - Need to start/stop server manually
- ❌ **Security** - Need to add authentication for production

---

### Solution 3: Use REST Wrapper (Best for Apps)

REST Wrapper provides a simpler HTTP API on top of MCP.

#### Setup:

```bash
# Terminal 1: Start MCP Server in HTTP mode
MCP_TRANSPORT=http node /absolute/path/to/sql-server-mcp/dist/index.js

# Terminal 2: Start REST Wrapper
node /absolute/path/to/rest-wrapper.js
```

#### Usage:

**From Web App:**
```javascript
// Simple REST API calls
const response = await axios.get('http://localhost:4000/api/databases');
const tables = await axios.get('http://localhost:4000/api/tables');
const result = await axios.post('http://localhost:4000/api/query', {
  sqlQuery: 'SELECT * FROM Users LIMIT 10'
});
```

#### Benefits:
- ✅ **Simple API** - Standard REST endpoints
- ✅ **Multiple Apps** - Serve web, mobile, scripts
- ✅ **Developer-Friendly** - No need to understand MCP protocol
- ✅ **Easy Integration** - Use any HTTP client

---

## 🎯 Choosing the Right Solution

| Use Case | Recommended Solution | Why |
|----------|---------------------|-----|
| **AI Extensions (Cline, Copilot)** | Solution 1: Isolated Instances | Each project needs own MCP instance |
| **Web Applications** | Solution 2 or 3: HTTP Mode/REST Wrapper | Shared instance for multiple requests |
| **Mobile Apps** | Solution 2 or 3: HTTP Mode/REST Wrapper | Network access needed |
| **Multiple AI Extensions** | Solution 1: Isolated Instances | Stdio mode doesn't support sharing |
| **Backend Services** | Solution 2 or 3: HTTP Mode/REST Wrapper | Continuous server needed |

---

## 📊 Comparison: Stdio vs HTTP Mode

| Feature | Stdio Mode (Solution 1) | HTTP Mode (Solution 2/3) |
|----------|------------------------|----------------------------|
| **AI Extensions** | ✅ Supported | ❌ Not supported |
| **Web Apps** | ❌ Not supported | ✅ Supported |
| **Mobile Apps** | ❌ Not supported | ✅ Supported |
| **Shared Instance** | ❌ No (isolated) | ✅ Yes (shared) |
| **Network Access** | ❌ Local only | ✅ Remote possible |
| **Lifecycle** | Session-based | Continuous |
| **Setup** | ⭐ Easy | ⭐⭐ Medium |
| **Use Case** | AI assistants | Web/mobile apps |

---

## 🔧 Fixing Your Current Setup

### For AI Extensions (Cline, Copilot):

**You are doing it correctly!** Here's what should happen:

1. **Open Project A in VS Code**
2. **Open Cline**
3. **Ask:** "List all databases"
4. **Result:** Cline automatically starts MCP instance, executes query, shows results
5. **Close Cline**
6. **Result:** MCP instance stops automatically

7. **Open Project B in VS Code**
8. **Open Cline**
9. **Ask:** "List all databases"
10. **Result:** Cline starts NEW MCP instance, executes query, shows results
11. **Close Cline**
12. **Result:** This MCP instance stops automatically

**Key Understanding:**
- Each project gets its own MCP instance
- Instances do NOT connect to each other
- Instances start/stop automatically
- This is NORMAL and EXPECTED behavior

---

## 💡 Common Misconceptions

### Misconception 1: "I need to manually start MCP Server"

**Reality:** ❌ No, AI extensions start MCP automatically when needed

### Misconception 2: "I can share one MCP instance across projects"

**Reality:** ❌ No, stdio mode creates isolated instances per session

### Misconception 3: "I need to connect to running MCP instance"

**Reality:** ❌ No, AI extensions manage lifecycle automatically

### Misconception 4: "HTTP mode works with AI extensions"

**Reality:** ❌ No, AI extensions only support stdio mode

---

## 🎓 Best Practices

### For AI Extensions (Stdio Mode):

1. ✅ **Configure each project independently**
   - Each `.vscode/mcp.json` points to same MCP server code
   - Different databases if needed

2. ✅ **Let AI extensions manage lifecycle**
   - Don't manually start MCP server
   - Let Cline/Copilot start/stop it

3. ✅ **Use absolute path for consistency**
   - Point all projects to same MCP server location
   - Makes updates easier

4. ✅ **Build MCP server once**
   - Update MCP server code in one place
   - All projects use same version

### For Web/Mobile Apps (HTTP Mode):

1. ✅ **Start MCP server once**
   - Run in HTTP mode continuously
   - All apps connect to same instance

2. ✅ **Add authentication**
   - Protect API endpoints
   - Use API keys or tokens

3. ✅ **Implement error handling**
   - Handle connection failures
   - Retry logic

4. ✅ **Monitor performance**
   - Track query times
   - Optimize slow queries

---

## 📚 Complete Documentation

| Documentation | Purpose |
|---------------|-----------|
| **PROJECT-ISOLATION-GUIDE.md** | Understanding project isolation |
| **STDIO-MODE-GUIDE.md** | Stdio mode details |
| **HTTP-MODE-GUIDE.md** | HTTP mode for web apps |
| **MULTI-PROJECT-GUIDE.md** | Multi-project setup |
| **INTEGRATION-GUIDE.md** | AI extension integration |
| **REST-WRAPPER-README.md** | REST API wrapper |

---

## 🎉 Summary

### The Answer to Your Problem:

**You are doing it correctly!** Here's what's happening:

1. ✅ You configured `.vscode/mcp.json` in Project B
2. ✅ When you open Cline in Project B, it will start a NEW MCP instance
3. ✅ This MCP instance is independent of the one in Project A
4. ✅ Both instances work correctly with their respective projects

### Key Understanding:

**Stdio Mode = Isolated Instances**
- Each project gets its own MCP instance
- Instances don't connect to each other
- This is by design, not a bug

**HTTP Mode = Shared Instance**
- One instance serves multiple apps
- But doesn't work with AI extensions

### What to Do:

**For AI Extensions (Cline, Copilot):**
- ✅ Configure `.vscode/mcp.json` in each project
- ✅ Let AI extensions start MCP automatically
- ✅ Each project gets its own isolated instance

**For Web/Mobile Apps:**
- ✅ Use HTTP Mode or REST Wrapper
- ✅ Start MCP server once in HTTP mode
- ✅ Multiple apps connect to same instance

---

**🎊 You're using it correctly! Just let AI extensions manage MCP lifecycle automatically.**