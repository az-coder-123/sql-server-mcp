# HTTP Mode Guide - SQL Server MCP Server

This guide explains how to run the SQL Server MCP server in HTTP mode as a standalone web server.

## 📋 Table of Contents

- [Overview](#overview)
- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
- [API Reference](#api-reference)
- [Usage Examples](#usage-examples)
- [Integration Guide](#integration-guide)
- [Troubleshooting](#troubleshooting)

---

## Overview

The SQL Server MCP server can run in **HTTP mode**, allowing it to function as a standalone REST API server. This enables:

- ✅ Integration with any HTTP client (curl, Postman, JavaScript, Python, etc.)
- ✅ Building custom web applications
- ✅ Testing MCP tools without AI assistants
- ✅ Integration with non-MCP systems

**Current Mode:** Stdio (for Cline/Claude Desktop)
**HTTP Mode:** Available for standalone usage

---

## Prerequisites

### 1. Dependencies Installed
```bash
npm install
```

### 2. Database Running
Ensure SQL Server is running:
```bash
docker ps | grep sqlserver
```

### 3. Environment Variables Configured
Create `.env` file:
```env
DB_HOST=localhost
DB_PORT=1433
DB_NAME=NetCoreCleanArchitectureDb
DB_USER=sa
DB_PASSWORD=<your_password>
DB_ENCRYPT=false
DB_TRUST_SERVER_CERT=true
```

### 4. Build Project
```bash
npm run build
```

---

## Quick Start

### Start HTTP Server

```bash
# Start MCP server in HTTP mode
MCP_TRANSPORT=http node dist/index.js
```

Output:
```
[dotenv@17.3.1] injecting env (6) from .env
MCP Server running on http://localhost:3000/mcp
```

### Default Configuration

- **Port:** 3000 (configurable via `MCP_HTTP_PORT`)
- **Endpoint:** `/mcp`
- **Protocol:** JSON-RPC 2.0 over HTTP POST
- **Session Management:** Automatic with UUID generation

---

## API Reference

### MCP Protocol

The server implements the Model Context Protocol (MCP) specification using JSON-RPC 2.0.

### Base URL
```
http://localhost:3000/mcp
```

### Request Format

All requests must be POST with JSON body:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "method_name",
  "params": { ... }
}
```

### Response Format

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": { ... }
}
```

### Error Format

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "error": {
    "code": -32600,
    "message": "Invalid Request"
  }
}
```

---

## Available Methods

### 1. Initialize Connection

**Method:** `initialize`

Initialize MCP session and get available tools.

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
      "protocolVersion": "2024-11-05",
      "capabilities": {},
      "clientInfo": {
        "name": "my-client",
        "version": "1.0.0"
      }
    }
  }'
```

**Response:**
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "protocolVersion": "2024-11-05",
    "capabilities": {
      "tools": {}
    },
    "serverInfo": {
      "name": "sql-server-mcp",
      "version": "1.0.0"
    }
  }
}
```

---

### 2. List Available Tools

**Method:** `tools/list`

Get list of all available MCP tools.

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 2,
    "method": "tools/list"
  }'
```

**Response:**
```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "tools": [
      {
        "name": "list_databases",
        "description": "List all user-accessible databases on the SQL Server instance",
        "inputSchema": {
          "type": "object",
          "properties": {}
        }
      },
      {
        "name": "list_tables",
        "description": "List all tables and views in a database schema",
        "inputSchema": {
          "type": "object",
          "properties": {
            "schema": {
              "type": "string",
              "description": "Schema name (default: dbo)"
            }
          }
        }
      }
      // ... more tools
    ]
  }
}
```

---

### 3. Call MCP Tool

**Method:** `tools/call`

Execute a specific MCP tool.

**Syntax:**
```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 3,
    "method": "tools/call",
    "params": {
      "name": "tool_name",
      "arguments": {
        "param1": "value1"
      }
    }
  }'
```

---

## Usage Examples

### Example 1: List All Databases

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 10,
    "method": "tools/call",
    "params": {
      "name": "list_databases"
    }
  }'
```

**Response:**
```json
{
  "jsonrpc": "2.0",
  "id": 10,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "[\n  {\n    \"name\": \"NetCoreCleanArchitectureDb\"\n  }\n]"
      }
    ]
  }
}
```

---

### Example 2: List Tables

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 11,
    "method": "tools/call",
    "params": {
      "name": "list_tables",
      "arguments": {
        "schema": "dbo"
      }
    }
  }'
```

---

### Example 3: Describe Table

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 12,
    "method": "tools/call",
    "params": {
      "name": "describe_table",
      "arguments": {
        "tableName": "Users",
        "schema": "dbo"
      }
    }
  }'
```

---

### Example 4: Execute SQL Query

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 13,
    "method": "tools/call",
    "params": {
      "name": "execute_read_query",
      "arguments": {
        "sqlQuery": "SELECT COUNT(*) as total FROM Users"
      }
    }
  }'
```

---

### Example 5: Search Tables

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 14,
    "method": "tools/call",
    "params": {
      "name": "search_tables",
      "arguments": {
        "keyword": "Role"
      }
    }
  }'
```

---

## Integration Guide

### JavaScript/Node.js

```javascript
const axios = require('axios');

class MCPClient {
  constructor(baseUrl = 'http://localhost:3000/mcp') {
    this.baseUrl = baseUrl;
    this.requestId = 1;
  }

  async call(method, params = {}) {
    const response = await axios.post(this.baseUrl, {
      jsonrpc: "2.0",
      id: this.requestId++,
      method,
      params
    });
    return response.data;
  }

  async listDatabases() {
    const result = await this.call('tools/call', {
      name: 'list_databases'
    });
    return JSON.parse(result.result.content[0].text);
  }

  async listTables(schema = 'dbo') {
    const result = await this.call('tools/call', {
      name: 'list_tables',
      arguments: { schema }
    });
    return JSON.parse(result.result.content[0].text);
  }

  async executeQuery(sql) {
    const result = await this.call('tools/call', {
      name: 'execute_read_query',
      arguments: { sqlQuery: sql }
    });
    return JSON.parse(result.result.content[0].text);
  }
}

// Usage
async function main() {
  const client = new MCPClient();
  
  // List databases
  const databases = await client.listDatabases();
  console.log('Databases:', databases);
  
  // List tables
  const tables = await client.listTables();
  console.log('Tables:', tables);
  
  // Execute query
  const result = await client.executeQuery('SELECT COUNT(*) as total FROM Users');
  console.log('Users count:', result);
}

main();
```

---

### Python

```python
import requests
import json

class MCPClient:
    def __init__(self, base_url='http://localhost:3000/mcp'):
        self.base_url = base_url
        self.request_id = 1

    def call(self, method, params=None):
        response = requests.post(
            self.base_url,
            json={
                "jsonrpc": "2.0",
                "id": self.request_id,
                "method": method,
                "params": params or {}
            }
        )
        self.request_id += 1
        return response.json()

    def list_databases(self):
        result = self.call('tools/call', {
            'name': 'list_databases'
        })
        return json.loads(result['result']['content'][0]['text'])

    def list_tables(self, schema='dbo'):
        result = self.call('tools/call', {
            'name': 'list_tables',
            'arguments': {'schema': schema}
        })
        return json.loads(result['result']['content'][0]['text'])

    def execute_query(self, sql):
        result = self.call('tools/call', {
            'name': 'execute_read_query',
            'arguments': {'sqlQuery': sql}
        })
        return json.loads(result['result']['content'][0]['text'])

# Usage
if __name__ == '__main__':
    client = MCPClient()
    
    # List databases
    databases = client.list_databases()
    print('Databases:', databases)
    
    # List tables
    tables = client.list_tables()
    print('Tables:', tables)
    
    # Execute query
    result = client.execute_query('SELECT COUNT(*) as total FROM Users')
    print('Users count:', result)
```

---

### Go

```go
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
)

type MCPRequest struct {
	JSONRPC string      `json:"jsonrpc"`
	ID      int         `json:"id"`
	Method  string      `json:"method"`
	Params  interface{} `json:"params"`
}

type MCPResponse struct {
	JSONRPC string `json:"jsonrpc"`
	ID      int    `json:"id"`
	Result  struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
	} `json:"result"`
	Error *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

type MCPClient struct {
	BaseURL   string
	RequestID int
}

func NewMCPClient(baseURL string) *MCPClient {
	return &MCPClient{
		BaseURL:   baseURL,
		RequestID: 1,
	}
}

func (c *MCPClient) Call(method string, params interface{}) (*MCPResponse, error) {
	req := MCPRequest{
		JSONRPC: "2.0",
		ID:      c.RequestID,
		Method:  method,
		Params:  params,
	}
	c.RequestID++

	body, _ := json.Marshal(req)
	resp, err := http.Post(c.BaseURL, "application/json", bytes.NewBuffer(body))
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	var result MCPResponse
	err = json.NewDecoder(resp.Body).Decode(&result)
	if err != nil {
		return nil, err
	}

	return &result, nil
}

func main() {
	client := NewMCPClient("http://localhost:3000/mcp")

	// List databases
	result, err := client.Call("tools/call", map[string]interface{}{
		"name": "list_databases",
	})
	if err != nil {
		panic(err)
	}
	fmt.Printf("Databases: %s\n", result.Result.Content[0].Text)
}
```

---

## Configuration

### Environment Variables

| Variable | Default | Description |
|-----------|---------|-------------|
| `MCP_TRANSPORT` | `stdio` | Set to `http` for HTTP mode |
| `MCP_HTTP_PORT` | `3000` | HTTP server port |
| `DB_HOST` | `localhost` | SQL Server host |
| `DB_PORT` | `1433` | SQL Server port |
| `DB_NAME` | `master` | Database name |
| `DB_USER` | — | SQL Server username |
| `DB_PASSWORD` | — | SQL Server password |
| `DB_ENCRYPT` | `true` | Enable TLS encryption |
| `DB_TRUST_SERVER_CERT` | `false` | Trust self-signed certificates |

### Custom Port

```bash
MCP_TRANSPORT=http MCP_HTTP_PORT=8080 node dist/index.js
```

Server will run on: `http://localhost:8080/mcp`

---

## Available Tools

| Tool Name | Description | Parameters |
|------------|-------------|--------------|
| `list_databases` | List all user-accessible databases | None |
| `list_tables` | List tables and views in a schema | `schema` (optional) |
| `describe_table` | Get column details for a table | `tableName`, `schema` (optional) |
| `get_table_relationships` | Get foreign key relationships | `tableName`, `schema` (optional) |
| `search_tables` | Search tables/columns by keyword | `keyword` |
| `execute_read_query` | Execute SQL SELECT query | `sqlQuery` |
| `clear_cache` | Clear metadata cache | None |

---

## Security Considerations

### Read-Only Access
- Only `SELECT` queries are allowed
- `INSERT`, `UPDATE`, `DELETE` are blocked
- SQL injection protection enabled

### Query Validation
- AST-based parsing via `node-sql-parser`
- Keyword blocklist enforced
- Multi-statement blocking

### Row Limits
- Default: 100 rows per query
- Automatic `TOP N` injection
- Configurable via `QUERY_ROW_LIMIT`

### Timeout
- Default: 30 seconds per query
- Configurable via `QUERY_TIMEOUT_MS`

---

## Troubleshooting

### Server Won't Start

**Problem:** Connection refused
```bash
Error: connect ECONNREFUSED ::1:3000
```

**Solution:**
- Check if port is in use: `lsof -i :3000`
- Change port: `MCP_HTTP_PORT=3001 node dist/index.js`

---

### Database Connection Failed

**Problem:** Login failed
```bash
Login failed for user 'sa'
```

**Solution:**
- Verify credentials in `.env`
- Check SQL Server is running: `docker ps`
- Test connection: `node test-connection.js`

---

### Query Timeout

**Problem:** Query takes too long
```bash
Query timeout after 30000ms
```

**Solution:**
- Optimize query with indexes
- Reduce result set size
- Increase timeout: `QUERY_TIMEOUT_MS=60000 node dist/index.js`

---

### CORS Issues

**Problem:** Browser cannot access API

**Solution:** Add CORS middleware to Express app in `src/index.ts`:

```typescript
import cors from 'cors';

// In main() function
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type']
}));
```

Install cors: `npm install cors @types/cors`

---

## Testing

### Test All Tools

```bash
# Test 1: Initialize
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}'

# Test 2: List tools
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# Test 3: List databases
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_databases"}}'

# Test 4: Execute query
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"execute_read_query","arguments":{"sqlQuery":"SELECT COUNT(*) as total FROM Users"}}}'
```

---

## Advanced Usage

### Session Management

The HTTP server supports stateful sessions:

```typescript
// In src/index.ts
const httpTransport = new StreamableHTTPServerTransport({
  sessionIdGenerator: () => crypto.randomUUID(), // Stateful
  // sessionIdGenerator: undefined, // Stateless
});
```

**Stateful Mode:**
- Session ID generated automatically
- Session validation enforced
- State maintained in-memory

**Stateless Mode:**
- No session ID in responses
- No session validation
- Better for load balancing

### Custom Middleware

Add custom Express middleware:

```typescript
// Logging
app.use((req, res, next) => {
  console.log(`${req.method} ${req.path}`, req.body);
  next();
});

// Rate limiting
import rateLimit from 'express-rate-limit';
app.use(rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100
}));

// Authentication
app.use((req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
});
```

---

## Summary

- ✅ HTTP mode enables standalone server operation
- ✅ JSON-RPC 2.0 protocol
- ✅ Easy integration with any HTTP client
- ✅ Full MCP tool functionality available
- ✅ Read-only, secure database access
- ✅ Default port: 3000, endpoint: `/mcp`

For more information, see:
- [MCP Protocol Specification](https://spec.modelcontextprotocol.io/)
- [Project README](README.md)
- [TypeScript Source](src/index.ts)