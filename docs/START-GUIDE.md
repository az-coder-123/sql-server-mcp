# 🚀 Quick Start Guide - SQL Server MCP

Quick start guide to get started with SQL Server MCP Server.

## 📋 3 Ways to Use

### 1️⃣ Use with Cline (AI Assistant)
Simplest method - already configured!

```bash
# Cline automatically connects via .vscode/mcp.json
# Just ask questions about the database in Cline
```

**Examples:**
- "List all tables in database"
- "How many users are there?"
- "Describe the structure of Users table"

---

### 2️⃣ Run as REST API (HTTP Mode)
Run MCP server as a standalone web server.

**Step 1: Start MCP Server**
```bash
MCP_TRANSPORT=http node dist/index.js
```
MCP Server will run on: `http://localhost:3000/mcp`

**Step 2: Call API**
```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "list_databases"
    }
  }'
```

**📚 Detailed docs:** See [HTTP-MODE-GUIDE.md](HTTP-MODE-GUIDE.md)

---

### 3️⃣ Use REST Wrapper (Easiest for other apps)
REST wrapper converts MCP JSON-RPC to standard REST API.

**Step 1: Start MCP Server**
```bash
# Terminal 1
MCP_TRANSPORT=http node dist/index.js
```

**Step 2: Start REST Wrapper**
```bash
# Terminal 2
node rest-wrapper.js
```
REST Wrapper will run on: `http://localhost:4000`

**Step 3: Call API from your application**
```bash
# List databases
curl http://localhost:4000/api/databases

# List tables
curl http://localhost:4000/api/tables

# Execute query
curl -X POST http://localhost:4000/api/query \
  -H "Content-Type: application/json" \
  -d '{"sqlQuery": "SELECT COUNT(*) as total FROM Users"}'
```

**📚 Detailed docs:** See [REST-WRAPPER-README.md](REST-WRAPPER-README.md)

**🧪 Code example:** See [example-integration.js](example-integration.js)

---

## 🎯 Which Method to Choose?

| Method | Use When | Difficulty | Documentation |
|---------|----------|-------------|----------------|
| **Cline** | Using Cline/Claude Desktop | ⭐ Easy | Current |
| **HTTP Mode** | Want pure REST API | ⭐⭐ Medium | [HTTP-MODE-GUIDE.md](HTTP-MODE-GUIDE.md) |
| **REST Wrapper** | Integrating into other apps | ⭐ Easy | [REST-WRAPPER-README.md](REST-WRAPPER-README.md) |

---

## 📦 Quick Setup

### Prerequisites
- ✅ Node.js (v18+)
- ✅ Docker (to run SQL Server)
- ✅ npm packages

### 1. Clone & Install
```bash
cd /path/to/sql-server-mcp
npm install
```

### 2. Build TypeScript
```bash
npm run build
```

### 3. Start SQL Server
```bash
docker start sqlserver
# or
docker run -d --name sqlserver \
  -e 'ACCEPT_EULA=Y' \
  -e 'SA_PASSWORD=<your_password>' \
  -p 1433:1433 \
  mcr.microsoft.com/mssql/server:2022-latest
```

### 4. Configure Environment
File `.env` is already set up with:
```env
DB_HOST=localhost
DB_PORT=1433
DB_NAME=NetCoreCleanArchitectureDb
DB_USER=sa
DB_PASSWORD=<your_password>
DB_ENCRYPT=false
DB_TRUST_SERVER_CERT=true
```

---

## 🧪 Quick Tests

### Test with Cline
1. Open Cline in VS Code
2. Ask question: "List all databases"
3. See results! ✅

### Test REST Wrapper
```bash
# Terminal 1: Start MCP server
MCP_TRANSPORT=http node dist/index.js

# Terminal 2: Start REST wrapper
node rest-wrapper.js

# Terminal 3: Test
node example-integration.js
```

### Test with curl
```bash
# 1. Start MCP server (Terminal 1)
MCP_TRANSPORT=http node dist/index.js

# 2. Test (Terminal 2)
curl http://localhost:4000/api/databases
```

---

## 📊 Available MCP Tools

| Tool | Function | How to Use |
|------|-----------|-------------|
| `list_databases` | List databases | GET /api/databases |
| `list_tables` | List tables | GET /api/tables |
| `describe_table` | Describe table structure | GET /api/tables/:tableName |
| `get_table_relationships` | Get relationships | GET /api/tables/:tableName/relationships |
| `search_tables` | Search tables | GET /api/search?keyword=xxx |
| `execute_read_query` | Execute SQL query | POST /api/query |
| `clear_cache` | Clear cache | DELETE /api/cache |

---

## 💻 Integration Examples

### JavaScript/Node.js
```javascript
const axios = require('axios');

// Get databases
const response = await axios.get('http://localhost:4000/api/databases');
console.log(response.data.data);

// Execute query
const result = await axios.post('http://localhost:4000/api/query', {
  sqlQuery: 'SELECT COUNT(*) as total FROM Users'
});
console.log(result.data.data);
```

### Python
```python
import requests

# Get databases
response = requests.get('http://localhost:4000/api/databases')
print(response.json()['data'])

# Execute query
result = requests.post('http://localhost:4000/api/query', json={
    'sqlQuery': 'SELECT COUNT(*) as total FROM Users'
})
print(result.json()['data'])
```

### React
```jsx
import { useState, useEffect } from 'react';
import axios from 'axios';

function App() {
  const [databases, setDatabases] = useState([]);

  useEffect(() => {
    axios.get('http://localhost:4000/api/databases')
      .then(res => setDatabases(res.data.data));
  }, []);

  return (
    <div>
      {databases.map(db => <div key={db.name}>{db.name}</div>)}
    </div>
  );
}
```

---

## 🔒 Security

### Read-Only Access
- ✅ Only `SELECT` queries allowed
- ❌ `INSERT`, `UPDATE`, `DELETE` blocked
- ✅ SQL injection protection enabled

### Best Practices
1. Don't expose MCP/REST wrapper to internet
2. Use authentication for production
3. Add rate limiting
4. Validate user input

---

## 🐛 Troubleshooting

### "Connection refused"
```bash
# Check MCP server running
curl http://localhost:3000/mcp

# Check REST wrapper running
curl http://localhost:4000/api/health
```

### "Login failed"
```bash
# Check credentials in .env
cat .env

# Check SQL Server running
docker ps | grep sqlserver
```

### "Database not found"
```bash
# Check database name in .env
grep DB_NAME .env

# List databases
curl http://localhost:4000/api/databases
```

---

## 📚 Detailed Documentation

| Documentation | Description |
|---------------|-------------|
| [README.md](README.md) | Main project documentation |
| [HTTP-MODE-GUIDE.md](HTTP-MODE-GUIDE.md) | Detailed HTTP mode guide |
| [REST-WRAPPER-README.md](REST-WRAPPER-README.md) | REST wrapper guide |
| [example-integration.js](example-integration.js) | Integration code examples |

---

## 🎉 Get Started Now!

### For Cline users:
1. ✅ Already configured in `.vscode/mcp.json`
2. ✅ Just ask database questions
3. ✅ No additional setup needed!

### For developers:
1. ✅ Choose method: HTTP Mode or REST Wrapper
2. ✅ Read corresponding documentation
3. ✅ Copy-paste code and run!

---

## 💡 Tips

- Use **Cline** for quick queries and debugging
- Use **REST Wrapper** for production apps
- Use **HTTP Mode** for direct integration
- Test first with `example-integration.js`
- Always validate SQL queries before executing

---

## 🤝 Support

If you encounter issues:
1. Check terminal logs
2. See Troubleshooting section
3. Check environment variables
4. Ensure SQL Server is running

---

**🎊 Happy using SQL Server MCP!**