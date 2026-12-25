# 🔄 Multi-Project Setup Guide - SQL Server MCP

How to use SQL Server MCP Server across multiple VS Code projects.

## 📋 Problem Scenario

You have SQL Server MCP Server set up in one project, but you want to use it in other projects. How do you configure this?

---

## 🎯 3 Approaches

### Approach 1: Use Absolute Path (Simplest)
Configure each project to point to the same MCP server using absolute path.

### Approach 2: Global NPM Package (Recommended)
Install MCP server as a global npm package.

### Approach 3: Shared Workspace (Best for Teams)
Keep MCP server in a shared workspace and reference it from other projects.

---

## 🚀 Approach 1: Absolute Path (Simplest)

### When to Use:
- ✅ Quick setup
- ✅ Personal development
- ✅ Local machine only

### Setup:

#### Step 1: Find Absolute Path of MCP Server

```bash
# Navigate to MCP server directory
cd /Users/trannamlong/PROJECT/sql-server-mcp

# Get absolute path
pwd
# Output: /Users/trannamlong/PROJECT/sql-server-mcp

# Verify dist/index.js exists
ls -la dist/index.js
```

#### Step 2: Configure New Project

Create or edit `.vscode/mcp.json` in your new project:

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

**Key Changes:**
- `${workspaceFolder}/dist/index.js` → `/absolute/path/to/dist/index.js`
- Absolute path instead of workspace-relative

#### Step 3: Verify

```bash
# Test MCP server from new project
node /Users/trannamlong/PROJECT/sql-server-mcp/dist/index.js
```

#### Step 4: Use in AI Extension

Open Cline/Copilot in new project and ask:
```
"List all databases"
```

---

### Pros & Cons:

| Pros | Cons |
|------|------|
| ✅ Quick setup | ❌ Hard-coded path |
| ✅ No installation needed | ❌ Doesn't work across different machines |
| ✅ Easy to test | ❌ Path changes if you move the MCP server |

---

## 🚀 Approach 2: Global NPM Package (Recommended)

### When to Use:
- ✅ Development across multiple projects
- ✅ Consistent configuration
- ✅ Easy to update
- ✅ Team usage

### Setup:

#### Step 1: Publish as Global Package

From MCP server directory:

```bash
# Navigate to MCP server
cd /Users/trannamlong/PROJECT/sql-server-mcp

# Update package.json for global package
```

**Modify package.json:**

```json
{
  "name": "@your-org/sql-server-mcp",
  "version": "1.0.0",
  "description": "SQL Server MCP Server",
  "main": "dist/index.js",
  "bin": {
    "sql-server-mcp": "./dist/index.js"
  },
  "files": [
    "dist/**/*",
    "src/**/*",
    "package.json",
    "README.md"
  ],
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.0.0",
    "mssql": "^11.0.0",
    "zod": "^3.0.0"
  },
  "devDependencies": {
    "@types/node": "^20.0.0",
    "typescript": "^5.0.0"
  },
  "scripts": {
    "build": "tsc",
    "start": "node dist/index.js",
    "prepublishOnly": "npm run build"
  }
}
```

#### Step 2: Build and Link Globally

```bash
# Build TypeScript
npm run build

# Link globally (development mode)
npm link

# OR publish to npm registry (production mode)
npm publish
```

#### Step 3: Use in Any Project

Create `.vscode/mcp.json` in any project:

```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "sql-server-mcp",
      "args": [],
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

**Key Changes:**
- `"command": "node", "args": [...]` → `"command": "sql-server-mcp", "args": []`
- Use package name instead of absolute path

#### Step 4: Verify

```bash
# Test global command
sql-server-mcp

# Check if command is available
which sql-server-mcp
```

---

### Pros & Cons:

| Pros | Cons |
|------|------|
| ✅ Clean configuration | ❌ Requires npm package setup |
| ✅ Easy to update | ❌ Need to publish/link |
| ✅ Works across machines | ❌ Team needs to install |
| ✅ Standard approach | ❌ Version management needed |

---

## 🚀 Approach 3: Shared Workspace (Best for Teams)

### When to Use:
- ✅ Team development
- ✅ Multiple developers
- ✅ Centralized management
- ✅ Version control

### Setup:

#### Step 1: Create Shared Workspace Structure

```
~/Dev/
├── mcp-servers/
│   └── sql-server-mcp/          # MCP server code
│       ├── dist/
│       ├── src/
│       ├── package.json
│       └── README.md
├── project-a/                   # Project A
│   ├── .vscode/
│   │   └── mcp.json
│   └── src/
├── project-b/                   # Project B
│   ├── .vscode/
│   │   └── mcp.json
│   └── src/
└── project-c/                   # Project C
    ├── .vscode/
    │   └── mcp.json
    └── src/
```

#### Step 2: Configure Projects with Relative Path

**Project A - .vscode/mcp.json:**
```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/../mcp-servers/sql-server-mcp/dist/index.js"],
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

**Project B - .vscode/mcp.json:**
```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/../mcp-servers/sql-server-mcp/dist/index.js"],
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

#### Step 3: Use Multi-Root Workspace in VS Code

Create `.code-workspace` file:

```json
{
  "folders": [
    {
      "path": "./mcp-servers/sql-server-mcp",
      "name": "MCP Server"
    },
    {
      "path": "./project-a",
      "name": "Project A"
    },
    {
      "path": "./project-b",
      "name": "Project B"
    }
  ],
  "settings": {
    "mcp.servers": {
      "sql-server-mcp": {
        "type": "stdio",
        "command": "node",
        "args": ["${workspaceFolder}/mcp-servers/sql-server-mcp/dist/index.js"],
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
}
```

#### Step 4: Open Workspace

```bash
# Open multi-root workspace
code ~/Dev/my-workspace.code-workspace
```

---

### Pros & Cons:

| Pros | Cons |
|------|------|
| ✅ Centralized management | ❌ Requires workspace setup |
| ✅ Version control | ❌ Complex for simple use |
| ✅ Team collaboration | ❌ Multi-root learning curve |
| ✅ Easy updates | ❌ Path management |

---

## 🎯 Comparison of Approaches

| Feature | Absolute Path | Global Package | Shared Workspace |
|----------|---------------|----------------|------------------|
| **Setup Difficulty** | ⭐ Easy | ⭐⭐ Medium | ⭐⭐⭐ Complex |
| **Maintenance** | ⭐ Low | ⭐⭐ Medium | ⭐⭐⭐ High |
| **Team Friendly** | ❌ No | ✅ Yes | ✅ Yes |
| **Machine Independent** | ❌ No | ✅ Yes | ⚠️ Relative |
| **Update Ease** | ⭐ Low | ✅ High | ✅ High |
| **Best For** | Personal | Teams | Teams/Monorepo |

---

## 💡 Recommended Approach

### For Personal Development:
**Use Absolute Path (Approach 1)**
- Simplest setup
- Quick to implement
- No extra configuration

### For Small Teams:
**Use Global Package (Approach 2)**
- Easy to share
- Version controlled
- Simple updates

### For Large Teams / Monorepo:
**Use Shared Workspace (Approach 3)**
- Centralized management
- Full version control
- Team collaboration

---

## 🔧 Step-by-Step: Quick Setup for New Project

### Using Absolute Path (Most Common)

#### Step 1: Get MCP Server Path
```bash
cd /Users/trannamlong/PROJECT/sql-server-mcp
pwd
# Remember this path
```

#### Step 2: Navigate to New Project
```bash
cd /path/to/your/new/project
```

#### Step 3: Create .vscode Directory
```bash
mkdir -p .vscode
```

#### Step 4: Create mcp.json
```bash
cat > .vscode/mcp.json << 'EOF'
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["/Users/trannamlong/PROJECT/sql-server-mcp/dist/index.js"],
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
EOF
```

#### Step 5: Test in AI Extension
```
# Open Cline/Copilot
# Type: "List all databases"
```

---

## 🔍 Troubleshooting

### Problem: MCP server not found

**Solution:**
```bash
# Check if dist/index.js exists
ls -la /Users/trannamlong/PROJECT/sql-server-mcp/dist/index.js

# If not, build it
cd /Users/trannamlong/PROJECT/sql-server-mcp
npm run build
```

---

### Problem: Different databases for different projects

**Solution:**

**Project A - .vscode/mcp.json:**
```json
{
  "servers": {
    "dev-db": {
      "type": "stdio",
      "command": "node",
      "args": ["/Users/trannamlong/PROJECT/sql-server-mcp/dist/index.js"],
      "env": {
        "DB_NAME": "DevDatabase",
        "DB_USER": "dev_user",
        "DB_PASSWORD": "dev_password"
      }
    }
  }
}
```

**Project B - .vscode/mcp.json:**
```json
{
  "servers": {
    "prod-db": {
      "type": "stdio",
      "command": "node",
      "args": ["/Users/trannamlong/PROJECT/sql-server-mcp/dist/index.js"],
      "env": {
        "DB_NAME": "ProductionDatabase",
        "DB_USER": "prod_user",
        "DB_PASSWORD": "prod_password"
      }
    }
  }
}
```

---

### Problem: Path doesn't work on different machines

**Solution:**
- Use Global Package approach (Approach 2)
- Or use environment variables for paths:
  ```json
  {
    "servers": {
      "sql-server-mcp": {
        "command": "node",
        "args": ["${env:MCP_SERVER_PATH}/dist/index.js"]
      }
    }
  }
  ```

---

## 📝 Template: Quick Copy-Paste

### For New Projects

Create `.vscode/mcp.json`:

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

**Just replace the path if needed!**

---

## 🎓 Best Practices

### 1. Use Environment Variables for Sensitive Data

```json
{
  "servers": {
    "sql-server-mcp": {
      "env": {
        "DB_PASSWORD": "${env:DB_PASSWORD}"
      }
    }
  }
}
```

### 2. Document Your Setup

Create `README.md` in each project:

```markdown
## MCP Configuration

This project uses SQL Server MCP Server located at:
`/Users/trannamlong/PROJECT/sql-server-mcp`

Database: NetCoreCleanArchitectureDb
```

### 3. Version Control MCP Server

```bash
# Include MCP server in git
cd /Users/trannamlong/PROJECT/sql-server-mcp
git add .
git commit -m "Update MCP server"
git push
```

### 4. Keep MCP Server Updated

```bash
# Regularly update and build
cd /Users/trannamlong/PROJECT/sql-server-mcp
git pull
npm install
npm run build
```

---

## 📚 Related Documentation

- [STDIO-MODE-GUIDE.md](STDIO-MODE-GUIDE.md) - Stdio mode details
- [INTEGRATION-GUIDE.md](INTEGRATION-GUIDE.md) - AI extension integration
- [START-GUIDE.md](START-GUIDE.md) - Quick start guide

---

## 🎉 Summary

### Quick Answer:

To use SQL Server MCP in another project:

1. **Create `.vscode/mcp.json` in new project**
2. **Configure with absolute path to MCP server**
3. **Use in AI extension (Cline/Copilot)**

### Example Configuration:

```json
{
  "servers": {
    "sql-server-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/sql-server-mcp/dist/index.js"],
      "env": { /* database credentials */ }
    }
  }
}
```

### Choose Your Approach:

- **Personal/Quick**: Absolute Path (Approach 1)
- **Small Team**: Global Package (Approach 2)
- **Large Team/Monorepo**: Shared Workspace (Approach 3)

---

**🎊 You can now use SQL Server MCP across all your projects!**