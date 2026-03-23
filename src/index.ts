#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import dotenv from 'dotenv';
import express from 'express';
import { z } from 'zod';

import { invalidateCache } from './cache/schemaCache';
import { closePool } from './config/database';
import { getColumnDistribution } from './tools/columnTools';
import { listConstraints } from './tools/constraintTools';
import { validateDataIntegrity } from './tools/dataIntegrityTools';
import { getDataProfile } from './tools/dataProfileTools';
import { getTableDependencies } from './tools/dependencyTools';
import { createEntityRelationshipDiagram } from './tools/diagramTools';
import { generateSchemaDocumentation } from './tools/documentationTools';
import { exportTableData } from './tools/exportTools';
import { getProcedureDefinition } from './tools/procedureDefinitionTools';
import { executeReadQuery } from './tools/queryTools';
import { listSchemas } from './tools/schemaManagementTools';
import {
    describeTable,
    getTableRelationships,
    listDatabases,
    listTables,
    searchTables,
} from './tools/schemaTools';
import { getServerInfo } from './tools/serverInfoTools';
import { listStoredProcedures } from './tools/storedProcedureTools';
import { analyzeTable } from './tools/tableAnalysisTools';
import { getTableIndexes } from './tools/tableIndexTools';
import { getTableStatistics } from './tools/tableStatisticsTools';
import { getColumnUsage } from './tools/usageTools';
import { getUserPermissions, listUsers } from './tools/userTools';
import { getViewDefinition } from './tools/viewTools';
import { ToolResult } from './types';

dotenv.config();

function formatResult(result: ToolResult) {
    if (result.success) {
        return {
            content: [{ type: 'text' as const, text: JSON.stringify(result.data, null, 2) }],
        };
    }
    return {
        content: [{ type: 'text' as const, text: JSON.stringify(result.error, null, 2) }],
        isError: true,
    };
}

// --- Create MCP Server ---

const server = new McpServer(
    {
        name: 'sql-server-mcp',
        version: '1.0.0',
    },
    {
        capabilities: {
            tools: {},
        },
    }
);

// --- Register Tools ---

server.registerTool(
    'list_databases',
    { description: 'List all user-accessible databases on the SQL Server instance' },
    async () => formatResult(await listDatabases())
);

server.registerTool(
    'list_schemas',
    { description: 'List all schemas in database with table and view counts' },
    async () => formatResult(await listSchemas())
);

server.registerTool(
    'list_tables',
    {
        description: 'List all tables and views in a database schema',
        inputSchema: z.object({
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ schema }) => formatResult(await listTables(schema))
);

server.registerTool(
    'describe_table',
    {
        description: 'Get column details (name, type, PK, description) for a table',
        inputSchema: z.object({
            tableName: z.string().describe('Name of the table to describe'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ tableName, schema }) =>
        formatResult(await describeTable(tableName, schema))
);

server.registerTool(
    'get_table_relationships',
    {
        description: 'Get foreign key relationships for a table (helps with JOINs)',
        inputSchema: z.object({
            tableName: z.string().describe('Name of the table'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ tableName, schema }) =>
        formatResult(await getTableRelationships(tableName, schema))
);

server.registerTool(
    'search_tables',
    {
        description: 'Search for tables/columns/descriptions matching a keyword',
        inputSchema: z.object({
            keyword: z
                .string()
                .describe('Search keyword to match table names, column names, or descriptions'),
        }),
    },
    async ({ keyword }) => formatResult(await searchTables(keyword))
);

server.registerTool(
    'execute_read_query',
    {
        description: 'Execute a read-only SQL SELECT query (automatically validated and row-limited)',
        inputSchema: z.object({
            sqlQuery: z.string().describe('T-SQL SELECT query to execute'),
        }),
    },
    async ({ sqlQuery }) => formatResult(await executeReadQuery(sqlQuery))
);

server.registerTool(
    'get_table_statistics',
    {
        description: 'Get table statistics including row count, size, and timestamps',
        inputSchema: z.object({
            tableName: z.string().describe('Name of the table'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ tableName, schema }) =>
        formatResult(await getTableStatistics(tableName, schema))
);

server.registerTool(
    'get_table_indexes',
    {
        description: 'Get all indexes for a table with column details',
        inputSchema: z.object({
            tableName: z.string().describe('Name of the table'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ tableName, schema }) =>
        formatResult(await getTableIndexes(tableName, schema))
);

server.registerTool(
    'analyze_table',
    {
        description: 'Analyze table data to get distribution statistics for each column',
        inputSchema: z.object({
            tableName: z.string().describe('Name of the table'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ tableName, schema }) => formatResult(await analyzeTable(tableName, schema))
);

server.registerTool(
    'list_stored_procedures',
    {
        description: 'List all stored procedures and functions with parameters',
        inputSchema: z.object({
            schema: z
                .string()
                .optional()
                .describe('Schema name to filter (default: all schemas)'),
        }),
    },
    async ({ schema }) => formatResult(await listStoredProcedures(schema))
);

server.registerTool(
    'export_table_data',
    {
        description: 'Export table data to JSON or CSV format',
        inputSchema: z.object({
            tableName: z.string().describe('Name of the table'),
            format: z.enum(['json', 'csv']).describe('Export format'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
            whereClause: z
                .string()
                .optional()
                .describe('Optional WHERE clause to filter data'),
            limit: z
                .number()
                .optional()
                .describe('Maximum number of rows to export (default: 1000)'),
        }),
    },
    async ({ tableName, format, schema, whereClause, limit }) =>
        formatResult(await exportTableData(tableName, format, schema, whereClause, limit))
);

server.registerTool(
    'get_view_definition',
    {
        description: 'Get the SQL definition of a view along with referenced tables',
        inputSchema: z.object({
            viewName: z.string().describe('Name of the view'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ viewName, schema }) =>
        formatResult(await getViewDefinition(viewName, schema))
);

server.registerTool(
    'list_constraints',
    {
        description: 'List all constraints (PK, FK, Unique, Check) for a table or all tables',
        inputSchema: z.object({
            tableName: z.string().optional().describe('Optional table name to filter constraints'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ tableName, schema }) => formatResult(await listConstraints(tableName, schema))
);

server.registerTool(
    'get_server_info',
    { description: 'Get SQL Server information including version, edition, and status' },
    async () => formatResult(await getServerInfo())
);

server.registerTool(
    'get_procedure_definition',
    {
        description: 'Get the full SQL definition of a stored procedure or function',
        inputSchema: z.object({
            procedureName: z.string().describe('Name of the stored procedure or function'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ procedureName, schema }) =>
        formatResult(await getProcedureDefinition(procedureName, schema))
);

server.registerTool(
    'list_users',
    { description: 'List all database users and their roles' },
    async () => formatResult(await listUsers())
);

server.registerTool(
    'get_user_permissions',
    {
        description: 'Get detailed permissions for a specific user',
        inputSchema: z.object({
            userName: z.string().describe('Name of the user'),
            objectType: z
                .enum(['TABLE', 'VIEW', 'PROCEDURE', 'FUNCTION', 'SCHEMA'])
                .optional()
                .describe('Filter by object type'),
        }),
    },
    async ({ userName, objectType }) =>
        formatResult(await getUserPermissions(userName, objectType))
);

server.registerTool(
    'get_column_distribution',
    {
        description: 'Get detailed distribution statistics for a specific column',
        inputSchema: z.object({
            tableName: z.string().describe('Name of the table'),
            columnName: z.string().describe('Name of the column'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
            topN: z.number().optional().describe('Number of top values to return (default: 20)'),
            includeHistogram: z.boolean().optional().describe('Include histogram analysis (default: false)'),
        }),
    },
    async ({ tableName, columnName, schema, topN, includeHistogram }) =>
        formatResult(await getColumnDistribution(tableName, columnName, schema, topN, includeHistogram))
);

server.registerTool(
    'get_table_dependencies',
    {
        description: 'Get full dependency map for a table (what it depends on and what depends on it)',
        inputSchema: z.object({
            tableName: z.string().describe('Name of the table'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ tableName, schema }) =>
        formatResult(await getTableDependencies(tableName, schema))
);

server.registerTool(
    'get_column_usage',
    {
        description: 'Get detailed usage information for a specific column (views, procedures, foreign keys, indexes)',
        inputSchema: z.object({
            tableName: z.string().describe('Name of the table'),
            columnName: z.string().describe('Name of the column'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ tableName, columnName, schema }) =>
        formatResult(await getColumnUsage(tableName, columnName, schema))
);

server.registerTool(
    'validate_data_integrity',
    {
        description: 'Validate data integrity for a table (FK violations, duplicates, null violations)',
        inputSchema: z.object({
            tableName: z.string().describe('Name of the table'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
            checkFK: z.boolean().optional().describe('Check foreign key violations (default: true)'),
            checkDuplicates: z.boolean().optional().describe('Check duplicate records (default: true)'),
            checkNulls: z.boolean().optional().describe('Check null violations (default: true)'),
        }),
    },
    async ({ tableName, schema, checkFK, checkDuplicates, checkNulls }) =>
        formatResult(await validateDataIntegrity(tableName, schema, checkFK, checkDuplicates, checkNulls))
);

server.registerTool(
    'get_data_profile',
    {
        description: 'Get comprehensive data profile for a table including quality metrics',
        inputSchema: z.object({
            tableName: z.string().describe('Name of the table'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
            sampleSize: z.number().optional().describe('Number of rows to sample (default: 10000)'),
        }),
    },
    async ({ tableName, schema, sampleSize }) =>
        formatResult(await getDataProfile(tableName, schema, sampleSize))
);

server.registerTool(
    'generate_schema_documentation',
    {
        description: 'Generate comprehensive schema documentation with tables, views, columns, and relationships',
        inputSchema: z.object({
            schema: z.string().optional().describe('Schema name to document (default: all schemas)'),
            includeViews: z.boolean().optional().describe('Include views in documentation (default: true)'),
        }),
    },
    async ({ schema, includeViews }) =>
        formatResult(await generateSchemaDocumentation(schema, includeViews))
);

server.registerTool(
    'create_entity_relationship_diagram',
    {
        description: 'Create entity relationship diagram in Mermaid, PlantUML, or DOT format',
        inputSchema: z.object({
            schema: z.string().describe('Schema name to diagram'),
            format: z.enum(['mermaid', 'plantuml', 'dot']).optional().describe('Diagram format (default: mermaid)'),
            includeViews: z.boolean().optional().describe('Include views in diagram (default: false)'),
        }),
    },
    async ({ schema, format, includeViews }) =>
        formatResult(await createEntityRelationshipDiagram(schema, format, includeViews))
);

server.registerTool(
    'clear_cache',
    { description: 'Clear the schema metadata cache to force fresh data from the database' },
    async () => {
        invalidateCache();
        return {
            content: [
                { type: 'text' as const, text: 'Cache cleared successfully.' },
            ],
        };
    }
);

// --- Start Server ---

async function main() {
    const transport = process.env.MCP_TRANSPORT || 'stdio';

    if (transport === 'http') {
        const app = express();
        const port = parseInt(process.env.MCP_HTTP_PORT || '3000', 10);
        const httpTransport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => crypto.randomUUID(),
        });

        // Express body parser
        app.use(express.json());

        // Handle all MCP requests
        app.use('/mcp', async (req, res) => {
            await httpTransport.handleRequest(req, res);
        });

        await server.connect(httpTransport);

        app.listen(port, () => {
            console.error(`MCP Server running on http://localhost:${port}/mcp`);
        });
    } else {
        // Default: stdio transport
        const stdioTransport = new StdioServerTransport();
        await server.connect(stdioTransport);
        console.error('MCP Server running on stdio');
    }
}

process.on('SIGINT', async () => {
    await closePool();
    process.exit(0);
});

process.on('SIGTERM', async () => {
    await closePool();
    process.exit(0);
});

main().catch((err) => {
    console.error('Fatal error starting MCP server:', err);
    process.exit(1);
});