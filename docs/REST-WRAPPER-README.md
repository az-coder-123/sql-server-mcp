# REST API Wrapper - SQL Server MCP

A simple REST API wrapper to make it easy for other applications to integrate with SQL Server MCP Server.

## 🎯 Why REST Wrapper?

MCP Server uses JSON-RPC 2.0 protocol, which can be difficult to integrate with traditional applications. REST Wrapper converts standard REST endpoints to MCP JSON-RPC calls, making it:

- ✅ Easy to integrate with any application
- ✅ Use popular HTTP clients (axios, fetch, curl)
- ✅ No need to understand MCP protocol
- ✅ Developer-friendly API

## 📋 Architecture

```
Your Application
    ↓ (REST API calls)
REST Wrapper (Express Server)
    ↓ (MCP JSON-RPC calls)
MCP Server (HTTP Mode)
    ↓
SQL Server Database
```

## 🚀 Quick Start

### 1. Install Dependencies

```bash
npm install express axios
```

Or use package.json:
```bash
cp rest-wrapper-package.json package-rest.json
npm install
```

### 2. Start MCP Server (HTTP Mode)

```bash
MCP_TRANSPORT=http node dist/index.js
```

MCP Server will run on: `http://localhost:3000/mcp`

### 3. Start REST Wrapper

```bash
node rest-wrapper.js
```

REST Wrapper will run on: `http://localhost:4000`

### 4. Call API from Your Application

```bash
curl http://localhost:4000/api/databases
```

## 📚 API Endpoints

### 1. Health Check

**GET** `/api/health`

Check the status of MCP Server.

```bash
curl http://localhost:4000/api/health
```

**Response:**
```json
{
  "status": "healthy",
  "mcpServer": "http://localhost:3000/mcp",
  "serverInfo": {
    "name": "sql-server-mcp",
    "version": "1.0.0"
  }
}
```

---

### 2. List Databases

**GET** `/api/databases`

List all databases.

```bash
curl http://localhost:4000/api/databases
```

**Response:**
```json
{
  "success": true,
  "count": 1,
  "data": [
    {
      "name": "NetCoreCleanArchitectureDb"
    }
  ]
}
```

---

### 3. List Tables

**GET** `/api/tables`

List all tables in a schema.

**Query Parameters:**
- `schema` (optional) - Schema name (default: dbo)

```bash
# List tables in default schema (dbo)
curl http://localhost:4000/api/tables

# List tables in different schema
curl http://localhost:4000/api/tables?schema=custom_schema
```

**Response:**
```json
{
  "success": true,
  "schema": "dbo",
  "count": 6,
  "data": [
    { "TABLE_SCHEMA": "dbo", "TABLE_NAME": "Permissions" },
    { "TABLE_SCHEMA": "dbo", "TABLE_NAME": "Products" },
    { "TABLE_SCHEMA": "dbo", "TABLE_NAME": "RolePermissions" },
    { "TABLE_SCHEMA": "dbo", "TABLE_NAME": "Roles" },
    { "TABLE_SCHEMA": "dbo", "TABLE_NAME": "Users" },
    { "TABLE_SCHEMA": "dbo", "TABLE_NAME": "Users_Roles" }
  ]
}
```

---

### 4. Describe Table

**GET** `/api/tables/:tableName`

Get detailed information about a table.

**Query Parameters:**
- `schema` (optional) - Schema name (default: dbo)

```bash
# Describe Users table
curl http://localhost:4000/api/tables/Users

# Describe table in different schema
curl http://localhost:4000/api/tables/Products?schema=custom_schema
```

**Response:**
```json
{
  "success": true,
  "tableName": "Users",
  "schema": "dbo",
  "columns": 12,
  "data": [
    {
      "COLUMN_NAME": "Id",
      "DATA_TYPE": "uniqueidentifier",
      "IS_NULLABLE": "NO",
      "COLUMN_DEFAULT": null
    },
    {
      "COLUMN_NAME": "Username",
      "DATA_TYPE": "nvarchar",
      "IS_NULLABLE": "NO",
      "COLUMN_DEFAULT": null
    },
    {
      "COLUMN_NAME": "Email",
      "DATA_TYPE": "nvarchar",
      "IS_NULLABLE": "NO",
      "COLUMN_DEFAULT": null
    }
  ]
}
```

---

### 5. Table Relationships

**GET** `/api/tables/:tableName/relationships`

Get foreign key relationships of a table.

**Query Parameters:**
- `schema` (optional) - Schema name (default: dbo)

```bash
# View relationships of Users table
curl http://localhost:4000/api/tables/Users/relationships
```

**Response:**
```json
{
  "success": true,
  "tableName": "Users",
  "schema": "dbo",
  "count": 1,
  "data": [
    {
      "ForeignKeyName": "FK_Users_Roles_RoleId",
      "TableName": "Users",
      "ColumnName": "RoleId",
      "ReferencedTable": "Roles",
      "ReferencedColumn": "Id"
    }
  ]
}
```

---

### 6. Search Tables

**GET** `/api/search`

Search tables and columns by keyword.

**Query Parameters:**
- `keyword` (required) - Search keyword

```bash
# Search tables with keyword "Role"
curl http://localhost:4000/api/search?keyword=Role

# Search tables with keyword "User"
curl http://localhost:4000/api/search?keyword=User
```

**Response:**
```json
{
  "success": true,
  "keyword": "Role",
  "count": 3,
  "data": [
    { "TABLE_SCHEMA": "dbo", "TABLE_NAME": "RolePermissions" },
    { "TABLE_SCHEMA": "dbo", "TABLE_NAME": "Roles" },
    { "TABLE_SCHEMA": "dbo", "TABLE_NAME": "Users_Roles" }
  ]
}
```

---

### 7. Execute SQL Query

**POST** `/api/query`

Execute SQL SELECT query.

**Request Body:**
```json
{
  "sqlQuery": "SELECT COUNT(*) as total FROM Users"
}
```

```bash
curl -X POST http://localhost:4000/api/query \
  -H "Content-Type: application/json" \
  -d '{
    "sqlQuery": "SELECT COUNT(*) as total FROM Users"
  }'
```

**Response:**
```json
{
  "success": true,
  "rows": 1,
  "data": [
    { "total": 4 }
  ]
}
```

**Other query examples:**
```bash
# Get top 5 users
curl -X POST http://localhost:4000/api/query \
  -H "Content-Type: application/json" \
  -d '{
    "sqlQuery": "SELECT TOP 5 Username, Email FROM Users ORDER BY CreatedAt DESC"
  }'

# Count products
curl -X POST http://localhost:4000/api/query \
  -H "Content-Type: application/json" \
  -d '{
    "sqlQuery": "SELECT COUNT(*) as total FROM Products"
  }'

# Join tables
curl -X POST http://localhost:4000/api/query \
  -H "Content-Type: application/json" \
  -d '{
    "sqlQuery": "SELECT u.Username, r.Name as RoleName FROM Users u LEFT JOIN Users_Roles ur ON u.Id = ur.UserId LEFT JOIN Roles r ON ur.RoleId = r.Id"
  }'
```

---

### 8. Clear Cache

**DELETE** `/api/cache`

Clear metadata cache to force fresh data from database.

```bash
curl -X DELETE http://localhost:4000/api/cache
```

**Response:**
```json
{
  "success": true,
  "message": "Cache cleared successfully"
}
```

---

### 9. List Available Tools

**GET** `/api/tools`

List all available MCP tools.

```bash
curl http://localhost:4000/api/tools
```

**Response:**
```json
{
  "success": true,
  "count": 7,
  "tools": [
    {
      "name": "list_databases",
      "description": "List all user-accessible databases on the SQL Server instance",
      "parameters": {}
    },
    {
      "name": "list_tables",
      "description": "List all tables and views in a database schema",
      "parameters": {
        "schema": {
          "type": "string",
          "description": "Schema name (default: dbo)"
        }
      }
    },
    {
      "name": "execute_read_query",
      "description": "Execute a read-only SQL SELECT query",
      "parameters": {
        "sqlQuery": {
          "type": "string",
          "description": "T-SQL SELECT query to execute"
        }
      }
    }
  ]
}
```

---

## 💻 Integration Examples

### JavaScript/Node.js

```javascript
const axios = require('axios');

const API_BASE_URL = 'http://localhost:4000/api';

// Get list of databases
async function getDatabases() {
  const response = await axios.get(`${API_BASE_URL}/databases`);
  console.log('Databases:', response.data.data);
  return response.data.data;
}

// Get list of tables
async function getTables() {
  const response = await axios.get(`${API_BASE_URL}/tables`);
  console.log('Tables:', response.data.data);
  return response.data.data;
}

// Describe a table
async function describeTable(tableName) {
  const response = await axios.get(`${API_BASE_URL}/tables/${tableName}`);
  console.log('Table structure:', response.data.data);
  return response.data.data;
}

// Execute query
async function executeQuery(sql) {
  const response = await axios.post(`${API_BASE_URL}/query`, {
    sqlQuery: sql
  });
  console.log('Query result:', response.data.data);
  return response.data.data;
}

// Search tables
async function searchTables(keyword) {
  const response = await axios.get(`${API_BASE_URL}/search`, {
    params: { keyword }
  });
  console.log('Search results:', response.data.data);
  return response.data.data;
}

// Usage
async function main() {
  // 1. Check health
  const health = await axios.get(`${API_BASE_URL}/health`);
  console.log('Server Status:', health.data.status);
  
  // 2. List databases
  const databases = await getDatabases();
  
  // 3. List tables
  const tables = await getTables();
  
  // 4. Describe Users table
  const usersTable = await describeTable('Users');
  
  // 5. Count users
  const userCount = await executeQuery('SELECT COUNT(*) as total FROM Users');
  console.log('Total users:', userCount[0].total);
  
  // 6. Search tables with keyword "Role"
  const roleTables = await searchTables('Role');
  console.log('Role-related tables:', roleTables);
}

main().catch(console.error);
```

---

### Python

```python
import requests
from typing import List, Dict, Any

API_BASE_URL = 'http://localhost:4000/api'

class DatabaseClient:
    def __init__(self, base_url: str = API_BASE_URL):
        self.base_url = base_url
    
    def get_databases(self) -> List[Dict[str, Any]]:
        """Get list of databases"""
        response = requests.get(f'{self.base_url}/databases')
        return response.json()['data']
    
    def get_tables(self, schema: str = 'dbo') -> List[Dict[str, Any]]:
        """Get list of tables"""
        response = requests.get(f'{self.base_url}/tables', params={'schema': schema})
        return response.json()['data']
    
    def describe_table(self, table_name: str, schema: str = 'dbo') -> List[Dict[str, Any]]:
        """Describe table structure"""
        response = requests.get(f'{self.base_url}/tables/{table_name}', params={'schema': schema})
        return response.json()['data']
    
    def execute_query(self, sql: str) -> List[Dict[str, Any]]:
        """Execute SQL query"""
        response = requests.post(f'{self.base_url}/query', json={'sqlQuery': sql})
        return response.json()['data']
    
    def search_tables(self, keyword: str) -> List[Dict[str, Any]]:
        """Search tables by keyword"""
        response = requests.get(f'{self.base_url}/search', params={'keyword': keyword})
        return response.json()['data']
    
    def get_table_relationships(self, table_name: str, schema: str = 'dbo') -> List[Dict[str, Any]]:
        """Get table relationships"""
        response = requests.get(f'{self.base_url}/tables/{table_name}/relationships', params={'schema': schema})
        return response.json()['data']

# Usage
if __name__ == '__main__':
    client = DatabaseClient()
    
    # 1. Check health
    health = requests.get(f'{API_BASE_URL}/health').json()
    print(f"Server Status: {health['status']}")
    
    # 2. List databases
    databases = client.get_databases()
    print(f"Databases: {databases}")
    
    # 3. List tables
    tables = client.get_tables()
    print(f"Tables: {len(tables)} tables found")
    
    # 4. Describe Users table
    users_table = client.describe_table('Users')
    print(f"Users table has {len(users_table)} columns")
    
    # 5. Count users
    user_count = client.execute_query('SELECT COUNT(*) as total FROM Users')
    print(f"Total users: {user_count[0]['total']}")
    
    # 6. Search tables with keyword "Role"
    role_tables = client.search_tables('Role')
    print(f"Role-related tables: {role_tables}")
```

---

### React.js

```jsx
import { useState, useEffect } from 'react';
import axios from 'axios';

const API_BASE_URL = 'http://localhost:4000/api';

function DatabaseExplorer() {
  const [databases, setDatabases] = useState([]);
  const [tables, setTables] = useState([]);
  const [queryResult, setQueryResult] = useState(null);
  const [sqlQuery, setSqlQuery] = useState('');

  // Fetch databases
  useEffect(() => {
    fetchDatabases();
    fetchTables();
  }, []);

  const fetchDatabases = async () => {
    try {
      const response = await axios.get(`${API_BASE_URL}/databases`);
      setDatabases(response.data.data);
    } catch (error) {
      console.error('Error:', error);
    }
  };

  const fetchTables = async () => {
    try {
      const response = await axios.get(`${API_BASE_URL}/tables`);
      setTables(response.data.data);
    } catch (error) {
      console.error('Error:', error);
    }
  };

  const executeQuery = async () => {
    try {
      const response = await axios.post(`${API_BASE_URL}/query`, {
        sqlQuery
      });
      setQueryResult(response.data.data);
    } catch (error) {
      console.error('Error:', error);
    }
  };

  return (
    <div>
      <h1>Database Explorer</h1>
      
      <h2>Databases ({databases.length})</h2>
      <ul>
        {databases.map(db => (
          <li key={db.name}>{db.name}</li>
        ))}
      </ul>

      <h2>Tables ({tables.length})</h2>
      <ul>
        {tables.map(table => (
          <li key={table.TABLE_NAME}>
            {table.TABLE_SCHEMA}.{table.TABLE_NAME}
          </li>
        ))}
      </ul>

      <h2>Execute Query</h2>
      <textarea
        value={sqlQuery}
        onChange={(e) => setSqlQuery(e.target.value)}
        placeholder="SELECT * FROM Users LIMIT 10"
      />
      <button onClick={executeQuery}>Execute</button>

      {queryResult && (
        <div>
          <h3>Results ({queryResult.length} rows)</h3>
          <table>
            <thead>
              <tr>
                {Object.keys(queryResult[0]).map(key => (
                  <th key={key}>{key}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {queryResult.map((row, index) => (
                <tr key={index}>
                  {Object.values(row).map((value, i) => (
                    <td key={i}>{value}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default DatabaseExplorer;
```

---

### C#

```csharp
using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;
using Newtonsoft.Json;

public class DatabaseClient
{
    private readonly HttpClient _httpClient;
    private const string BaseUrl = "http://localhost:4000/api";

    public DatabaseClient()
    {
        _httpClient = new HttpClient();
    }

    public async Task<List<DatabaseInfo>> GetDatabasesAsync()
    {
        var response = await _httpClient.GetAsync($"{BaseUrl}/databases");
        var json = await response.Content.ReadAsStringAsync();
        var result = JsonConvert.DeserializeObject<ApiResponse<List<DatabaseInfo>>>(json);
        return result.Data;
    }

    public async Task<List<TableInfo>> GetTablesAsync(string schema = "dbo")
    {
        var response = await _httpClient.GetAsync($"{BaseUrl}/tables?schema={schema}");
        var json = await response.Content.ReadAsStringAsync();
        var result = JsonConvert.DeserializeObject<ApiResponse<List<TableInfo>>>(json);
        return result.Data;
    }

    public async Task<List<ColumnInfo>> DescribeTableAsync(string tableName, string schema = "dbo")
    {
        var response = await _httpClient.GetAsync($"{BaseUrl}/tables/{tableName}?schema={schema}");
        var json = await response.Content.ReadAsStringAsync();
        var result = JsonConvert.DeserializeObject<ApiResponse<List<ColumnInfo>>>(json);
        return result.Data;
    }

    public async Task<List<Dictionary<string, object>>> ExecuteQueryAsync(string sql)
    {
        var payload = new { sqlQuery = sql };
        var content = new StringContent(JsonConvert.SerializeObject(payload), Encoding.UTF8, "application/json");
        var response = await _httpClient.PostAsync($"{BaseUrl}/query", content);
        var json = await response.Content.ReadAsStringAsync();
        var result = JsonConvert.DeserializeObject<ApiResponse<List<Dictionary<string, object>>>>(json);
        return result.Data;
    }

    public async Task<List<TableInfo>> SearchTablesAsync(string keyword)
    {
        var response = await _httpClient.GetAsync($"{BaseUrl}/search?keyword={keyword}");
        var json = await response.Content.ReadAsStringAsync();
        var result = JsonConvert.DeserializeObject<ApiResponse<List<TableInfo>>>(json);
        return result.Data;
    }
}

// DTO Classes
public class ApiResponse<T>
{
    public bool Success { get; set; }
    public T Data { get; set; }
}

public class DatabaseInfo
{
    public string Name { get; set; }
}

public class TableInfo
{
    public string TableSchema { get; set; }
    public string TableName { get; set; }
}

public class ColumnInfo
{
    public string ColumnName { get; set; }
    public string DataType { get; set; }
    public string IsNullable { get; set; }
}

// Usage
public static async Task Main()
{
    var client = new DatabaseClient();
    
    // Get databases
    var databases = await client.GetDatabasesAsync();
    Console.WriteLine($"Databases: {databases.Count}");
    
    // Get tables
    var tables = await client.GetTablesAsync();
    Console.WriteLine($"Tables: {tables.Count}");
    
    // Execute query
    var result = await client.ExecuteQueryAsync("SELECT COUNT(*) as total FROM Users");
    Console.WriteLine($"Total users: {result[0]["total"]}");
}
```

---

## ⚙️ Configuration

### Environment Variables

```bash
# MCP Server URL (default: http://localhost:3000/mcp)
export MCP_SERVER_URL=http://localhost:3000/mcp

# REST Wrapper Port (default: 4000)
export REST_PORT=4000

# Or run with custom config
MCP_SERVER_URL=http://custom-server:3000/mcp REST_PORT=5000 node rest-wrapper.js
```

### CORS Configuration

To enable CORS for browser-based apps, add middleware to `rest-wrapper.js`:

```javascript
const cors = require('cors');

app.use(cors({
  origin: '*', // Or specify specific origin
  methods: ['GET', 'POST', 'DELETE'],
  allowedHeaders: ['Content-Type']
}));
```

Install: `npm install cors`

---

## 🔒 Security

### Read-Only Access
- Only `SELECT` queries allowed
- `INSERT`, `UPDATE`, `DELETE` blocked
- SQL injection protection enabled

### Rate Limiting

Add rate limiting:

```javascript
const rateLimit = require('express-rate-limit');

app.use(rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100 // limit each IP to 100 requests per windowMs
}));
```

Install: `npm install express-rate-limit`

### Authentication

Add authentication middleware:

```javascript
app.use((req, res, next) => {
  const authHeader = req.headers.authorization;
  
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      error: 'Unauthorized'
    });
  }
  
  // Verify token
  const token = authHeader.substring(7);
  // Add your token verification logic here
  
  next();
});
```

---

## 🧪 Testing

### All Endpoints

```bash
# 1. Health check
curl http://localhost:4000/api/health

# 2. List databases
curl http://localhost:4000/api/databases

# 3. List tables
curl http://localhost:4000/api/tables

# 4. Describe table
curl http://localhost:4000/api/tables/Users

# 5. Table relationships
curl http://localhost:4000/api/tables/Users/relationships

# 6. Search tables
curl http://localhost:4000/api/search?keyword=Role

# 7. Execute query
curl -X POST http://localhost:4000/api/query \
  -H "Content-Type: application/json" \
  -d '{"sqlQuery": "SELECT COUNT(*) as total FROM Users"}'

# 8. Clear cache
curl -X DELETE http://localhost:4000/api/cache

# 9. List tools
curl http://localhost:4000/api/tools
```

---

## 🐛 Troubleshooting

### REST Wrapper Cannot Connect to MCP Server

**Problem:** Connection refused

**Solution:**
```bash
# 1. Check MCP Server running
curl http://localhost:3000/mcp

# 2. Check MCP_SERVER_URL port
export MCP_SERVER_URL=http://localhost:3000/mcp

# 3. Restart MCP Server
MCP_TRANSPORT=http node dist/index.js
```

### Query timeout

**Problem:** Request timeout

**Solution:**
- Optimize SQL query
- Reduce number of results
- Increase timeout in axios config

### CORS errors

**Problem:** Browser cannot access API

**Solution:**
- Add CORS middleware (see Configuration section)
- Or use proxy server

---

## 📊 Summary

| Feature | Details |
|---------|----------|
| **Protocols** | REST API → MCP JSON-RPC |
| **Default Port** | 4000 |
| **Dependencies** | express, axios |
| **Endpoints** | 9 endpoints |
| **Supported Queries** | SELECT only (read-only) |
| **Security** | Built-in MCP protection |

---

## 🔗 Related Documentation

- [HTTP Mode Guide](HTTP-MODE-GUIDE.md) - Detailed MCP HTTP Mode documentation
- [Project README](README.md) - Main project documentation
- [MCP Protocol](https://spec.modelcontextprotocol.io/) - MCP specification

---

## 📝 License

ISC

---

## 🤝 Contributing

Pull requests are welcome! Please:
1. Fork the project
2. Create a new feature branch
3. Commit changes
4. Push to branch
5. Open Pull Request