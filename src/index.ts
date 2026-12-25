#!/usr/bin/env node

import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import dotenv from 'dotenv';
import express from 'express';
import { z } from 'zod';

import { invalidateCache } from './cache/schemaCache';
import {
    closePool,
    formatDatabaseConnectionError,
    verifyDatabaseConnection,
} from './config/database';
import { generateApiDocumentation } from './tools/apiDocumentationTools';
import { backupDatabase, createDatabase, getBackupFileList, getBackupHeader, listBackups, restoreDatabase } from './tools/backupRestoreTools';
import { getColumnDistribution } from './tools/columnTools';
import { listConstraints } from './tools/constraintTools';
import { checkDatabaseConnections, disconnectDatabaseUsers, killDatabaseSessions } from './tools/databaseConnectionTools';
import { getDatabaseSummary, listTablesAll, searchAcrossDatabases } from './tools/databaseManagementTools';
import { validateDataIntegrity } from './tools/dataIntegrityTools';
import { getDataProfile } from './tools/dataProfileTools';
import { getTableDependencies } from './tools/dependencyTools';
import { createEntityRelationshipDiagram } from './tools/diagramTools';
import { generateSchemaDocumentation } from './tools/documentationTools';
import { exportTableData } from './tools/exportTools';
import { createMigrationScripts } from './tools/migrationTools';
import { analyzeNormalizationLevel, analyzeQueryPerformance, analyzeSchemaChangeImpact, detectCircularDependencies, suggestIndexOptimizations } from './tools/performanceAnalysisTools';
import { getProcedureDefinition } from './tools/procedureDefinitionTools';
import { executeReadQuery } from './tools/queryTools';
import { compareSchemas } from './tools/schemaComparisonTools';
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
import { auditUserPermissions, findUnusedStoredProcedures, listTriggers } from './tools/utilityTools';
import { getViewDefinition } from './tools/viewTools';
import { ToolResult } from './types';
import { extractApiKey, formatHostForUrl, isLoopbackHost, isValidApiKey } from './utils/httpAuth';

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

function createMcpServer(): McpServer {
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
    { description: 'List all user-accessible databases on SQL Server instance' },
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
    'generate_api_documentation',
    {
        description: 'Generate REST API documentation from database schema with inferred endpoints and schemas',
        inputSchema: z.object({
            schema: z.string().optional().describe('Schema name to document (default: dbo)'),
            baseUrl: z.string().optional().describe('Base URL for API endpoints (default: /api/v1)'),
            includeProcedures: z.boolean().optional().describe('Include stored procedures as API endpoints (default: true)'),
        }),
    },
    async ({ schema, baseUrl, includeProcedures }) =>
        formatResult(await generateApiDocumentation(schema, baseUrl, includeProcedures))
);

server.registerTool(
    'create_migration_scripts',
    {
        description: 'Generate migration scripts for schema changes with up/down migrations',
        inputSchema: z.object({
            changes: z.array(z.object({
                tableName: z.string().describe('Table name'),
                changeType: z.enum(['added', 'modified', 'removed']).describe('Change type'),
                columnChanges: z.array(z.object({
                    columnName: z.string().describe('Column name'),
                    changeType: z.enum(['added', 'modified', 'removed']).describe('Change type'),
                    oldDefinition: z.object({
                        dataType: z.string(),
                        isNullable: z.boolean(),
                        defaultValue: z.string().nullable(),
                        maxLength: z.number().nullable(),
                    }).optional(),
                    newDefinition: z.object({
                        dataType: z.string(),
                        isNullable: z.boolean(),
                        defaultValue: z.string().nullable(),
                        maxLength: z.number().nullable(),
                    }).optional(),
                })),
                indexChanges: z.array(z.object({
                    indexName: z.string(),
                    changeType: z.enum(['added', 'removed']),
                    definition: z.string().optional(),
                })),
                constraintChanges: z.array(z.object({
                    constraintName: z.string(),
                    changeType: z.enum(['added', 'removed', 'modified']),
                    definition: z.string().optional(),
                })),
            })).describe('Array of table changes to generate migration scripts for'),
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ changes, schema }) => formatResult(await createMigrationScripts(changes, schema))
);

server.registerTool(
    'compare_schemas',
    {
        description: 'Compare two schemas to identify differences in tables, views, and procedures',
        inputSchema: z.object({
            sourceSchema: z.string().optional().describe('Source schema name (default: dbo)'),
            targetSchema: z.string().optional().describe('Target schema name (default: dbo)'),
            targetDatabase: z.string().optional().describe('Target database name (default: same as current)'),
        }),
    },
    async ({ sourceSchema, targetSchema, targetDatabase }) =>
        formatResult(await compareSchemas(sourceSchema, targetSchema, targetDatabase))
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

// --- Backup & Restore Tools ---

server.registerTool(
    'backup_database',
    {
        description: 'Backup a SQL Server database to a .bak file with optional compression',
        inputSchema: z.object({
            databaseName: z.string().describe('Name of the database to backup'),
            backupPath: z.string().describe('Full path for the backup file (e.g., /var/opt/mssql/backup/mydb.bak)'),
            backupType: z.enum(['FULL', 'DIFFERENTIAL']).optional().describe('Backup type: FULL or DIFFERENTIAL (default: FULL)'),
            description: z.string().optional().describe('Optional description for the backup'),
        }),
    },
    async ({ databaseName, backupPath, backupType, description }) =>
        formatResult(await backupDatabase(databaseName, backupPath, backupType, description))
);

server.registerTool(
    'restore_database',
    {
        description: 'Restore a SQL Server database from a .bak file',
        inputSchema: z.object({
            databaseName: z.string().describe('Name of the database to restore'),
            backupPath: z.string().describe('Full path to the backup file (e.g., /var/opt/mssql/backup/mydb.bak)'),
            fileMoves: z.record(z.string(), z.string()).optional().describe('Optional map of logical file names to new physical paths'),
            withReplace: z.boolean().optional().describe('Replace existing database if it exists (default: false)'),
            autoDisconnect: z.boolean().optional().describe('Automatically disconnect users before restore (default: false)'),
        }),
    },
    async ({ databaseName, backupPath, fileMoves, withReplace, autoDisconnect }) =>
        formatResult(await restoreDatabase(databaseName, backupPath, fileMoves, withReplace, autoDisconnect))
);

server.registerTool(
    'get_backup_file_list',
    {
        description: 'Get the list of data and log files contained in a backup file',
        inputSchema: z.object({
            backupPath: z.string().describe('Full path to the backup file'),
        }),
    },
    async ({ backupPath }) => formatResult(await getBackupFileList(backupPath))
);

server.registerTool(
    'get_backup_header',
    {
        description: 'Get backup metadata and header information from a .bak file',
        inputSchema: z.object({
            backupPath: z.string().describe('Full path to the backup file'),
        }),
    },
    async ({ backupPath }) => formatResult(await getBackupHeader(backupPath))
);

server.registerTool(
    'list_backups',
    {
        description: 'List recent backup history from msdb, optionally filtered by database name',
        inputSchema: z.object({
            databaseName: z.string().optional().describe('Filter by database name (default: all databases)'),
        }),
    },
    async ({ databaseName }) => formatResult(await listBackups(databaseName))
);

server.registerTool(
    'create_database',
    {
        description: 'Create a new SQL Server database with specified options',
        inputSchema: z.object({
            databaseName: z.string().describe('Name of the database to create'),
            collation: z.string().optional().describe('Collation for the database (default: server default)'),
            initialSizeMB: z.number().optional().describe('Initial size in MB (default: server default)'),
            maxSizeMB: z.number().optional().describe('Maximum size in MB (default: UNLIMITED)'),
            fileGrowthMB: z.number().optional().describe('File growth increment in MB (default: 256)'),
        }),
    },
    async ({ databaseName, collation, initialSizeMB, maxSizeMB, fileGrowthMB }) =>
        formatResult(await createDatabase(databaseName, collation, initialSizeMB, maxSizeMB, fileGrowthMB))
);

// --- Database Management Tools ---

server.registerTool(
    'get_database_summary',
    {
        description: 'Get comprehensive summary of a database including statistics, size, schemas, and last backup',
        inputSchema: z.object({
            databaseName: z.string().describe('Name of the database'),
        }),
    },
    async ({ databaseName }) => formatResult(await getDatabaseSummary(databaseName))
);

server.registerTool(
    'list_tables_all',
    {
        description: 'List all tables across all databases or in a specific database',
        inputSchema: z.object({
            databaseFilter: z.string().optional().describe('Filter by database name (default: all databases)'),
        }),
    },
    async ({ databaseFilter }) => formatResult(await listTablesAll(databaseFilter))
);

server.registerTool(
    'search_across_databases',
    {
        description: 'Search for tables, columns, or procedures across all databases by keyword',
        inputSchema: z.object({
            keyword: z.string().describe('Search keyword'),
            searchIn: z.array(z.enum(['tables', 'columns', 'procedures'])).optional().describe('Where to search (default: tables and columns)'),
        }),
    },
    async ({ keyword, searchIn }) => formatResult(await searchAcrossDatabases(keyword, searchIn))
);

// --- Performance & Analysis Tools ---

server.registerTool(
    'suggest_index_optimizations',
    {
        description: 'Analyze and suggest index improvements including missing, unused, and fragmented indexes',
        inputSchema: z.object({
            schema: z.string().optional().describe('Schema name (default: dbo)'),
            topN: z.number().optional().describe('Number of recommendations to return (default: 10)'),
        }),
    },
    async ({ schema, topN }) => formatResult(await suggestIndexOptimizations(schema, topN))
);

server.registerTool(
    'analyze_query_performance',
    {
        description: 'Analyze query performance using execution statistics DMVs to find slow queries and bottlenecks',
        inputSchema: z.object({
            schema: z.string().optional().describe('Schema name (default: dbo)'),
            topN: z.number().optional().describe('Number of results to return (default: 10)'),
        }),
    },
    async ({ schema, topN }) => formatResult(await analyzeQueryPerformance(schema, topN))
);

server.registerTool(
    'detect_circular_dependencies',
    {
        description: 'Detect circular dependencies in foreign key relationships',
        inputSchema: z.object({
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ schema }) => formatResult(await detectCircularDependencies(schema))
);

server.registerTool(
    'analyze_normalization_level',
    {
        description: 'Analyze normalization level of tables using heuristic approach (1NF, 2NF, 3NF detection)',
        inputSchema: z.object({
            schema: z.string().optional().describe('Schema name (default: dbo)'),
            tableName: z.string().optional().describe('Specific table to analyze (default: all tables)'),
        }),
    },
    async ({ schema, tableName }) => formatResult(await analyzeNormalizationLevel(schema, tableName))
);

server.registerTool(
    'analyze_schema_change_impact',
    {
        description: 'Analyze impact of schema changes by finding all dependent objects',
        inputSchema: z.object({
            schema: z.string().optional().describe('Schema name (default: dbo)'),
            tableName: z.string().describe('Table name to analyze impact for'),
        }),
    },
    async ({ schema, tableName }) => formatResult(await analyzeSchemaChangeImpact(schema, tableName))
);

// --- Utility Tools ---

server.registerTool(
    'find_unused_stored_procedures',
    {
        description: 'Find stored procedures that are not executed recently or never executed',
        inputSchema: z.object({
            schema: z.string().optional().describe('Schema name (default: dbo)'),
            unusedDays: z.number().optional().describe('Number of days to consider as unused (default: 30)'),
        }),
    },
    async ({ schema, unusedDays }) => formatResult(await findUnusedStoredProcedures(schema, unusedDays))
);

server.registerTool(
    'list_triggers',
    {
        description: 'List all triggers in the database with details and dependencies',
        inputSchema: z.object({
            schema: z.string().optional().describe('Schema name (default: dbo)'),
        }),
    },
    async ({ schema }) => formatResult(await listTriggers(schema))
);

server.registerTool(
    'audit_user_permissions',
    {
        description: 'Audit user permissions for security analysis and compliance',
        inputSchema: z.object({
            userName: z.string().optional().describe('Specific user to audit (default: all users)'),
        }),
    },
    async ({ userName }) => formatResult(await auditUserPermissions(userName))
);

// --- Database Connection Tools ---

server.registerTool(
    'check_database_connections',
    {
        description: 'Check active connections to a database (useful before restore)',
        inputSchema: z.object({
            databaseName: z.string().optional().describe('Database name to check (default: all databases)'),
        }),
    },
    async ({ databaseName }) => formatResult(await checkDatabaseConnections(databaseName))
);

server.registerTool(
    'disconnect_database_users',
    {
        description: 'Disconnect all users from a database by setting access mode (useful before restore)',
        inputSchema: z.object({
            databaseName: z.string().describe('Database name to disconnect users from'),
            mode: z.enum(['SINGLE_USER', 'RESTRICTED_USER', 'MULTI_USER']).optional().describe('Access mode (default: SINGLE_USER)'),
            rollbackImmediate: z.boolean().optional().describe('Rollback active transactions immediately (default: true)'),
        }),
    },
    async ({ databaseName, mode, rollbackImmediate }) =>
        formatResult(await disconnectDatabaseUsers(databaseName, mode, rollbackImmediate))
);

server.registerTool(
    'kill_database_sessions',
    {
        description: 'Kill specific sessions connected to a database',
        inputSchema: z.object({
            databaseName: z.string().describe('Database name'),
            sessionIds: z.array(z.number()).optional().describe('Specific session IDs to kill (default: all sessions)'),
        }),
    },
    async ({ databaseName, sessionIds }) => formatResult(await killDatabaseSessions(databaseName, sessionIds))
);

    return server;
}

// --- Start Server ---

const transports = new Map<string, StreamableHTTPServerTransport>();
const sessionLastSeen = new Map<string, number>();

function getSessionId(req: express.Request): string | undefined {
    const header = req.headers['mcp-session-id'];
    return typeof header === 'string' ? header : undefined;
}

function sendJsonRpcError(res: express.Response, status: number, code: number, message: string) {
    res.status(status).json({
        jsonrpc: '2.0',
        error: { code, message },
        id: null,
    });
}

async function handleSessionRequest(req: express.Request, res: express.Response) {
    const sessionId = getSessionId(req);
    if (!sessionId) {
        sendJsonRpcError(res, 400, -32000, 'Bad Request: Mcp-Session-Id header is required');
        return;
    }

    const existing = transports.get(sessionId);
    if (!existing) {
        sendJsonRpcError(res, 404, -32001, 'Session not found');
        return;
    }

    touchSession(sessionId);
    try {
        await existing.handleRequest(req, res);
    } catch (error) {
        console.error(`Error handling MCP ${req.method} request:`, error);
        if (!res.headersSent) {
            sendJsonRpcError(res, 500, -32603, 'Internal server error');
        }
    }
}

/**
 * Checks the database at startup. In HTTP mode a failure is fatal (a long-running
 * service should fail fast). In stdio mode we only warn: desktop clients launch the
 * server on their own, and the pool connects lazily on the first tool call, so the
 * connection tools can still be used once the database becomes reachable.
 */
async function checkDatabaseAtStartup(fatal: boolean): Promise<void> {
    try {
        const dbTarget = await verifyDatabaseConnection();
        console.error(
            `Connected to SQL Server (${dbTarget.server}:${dbTarget.port}/${dbTarget.database})`
        );
    } catch (err) {
        console.error(formatDatabaseConnectionError(err));
        if (fatal) {
            console.error('Stopping MCP server because the database connection failed.');
            await closePool().catch(() => {});
            process.exit(1);
        }
        console.error('Continuing without a database connection; it will be retried on the next tool call.');
    }
}

function touchSession(sessionId: string) {
    sessionLastSeen.set(sessionId, Date.now());
}

function startIdleSessionSweeper(idleTimeoutMs: number) {
    if (idleTimeoutMs <= 0) {
        return;
    }
    const interval = Math.min(idleTimeoutMs, 60_000);
    const timer = setInterval(() => {
        const now = Date.now();
        for (const [sid, lastSeen] of sessionLastSeen.entries()) {
            if (now - lastSeen < idleTimeoutMs) {
                continue;
            }
            const transport = transports.get(sid);
            transports.delete(sid);
            sessionLastSeen.delete(sid);
            transport?.close().catch((error) => {
                console.error(`Error closing idle session ${sid}:`, error);
            });
        }
    }, interval);
    timer.unref();
}

async function main() {
    const transport = process.env.MCP_TRANSPORT || 'stdio';

    if (transport === 'http') {
        const app = express();
        const port = parseInt(process.env.MCP_HTTP_PORT || '3000', 10);
        const host = process.env.MCP_HTTP_HOST?.trim() || '127.0.0.1';
        const apiKey = process.env.MCP_API_KEY?.trim() || undefined;
        const allowUnauthenticated = process.env.MCP_ALLOW_UNAUTHENTICATED === 'true';
        const idleTimeoutMs = parseInt(process.env.MCP_SESSION_IDLE_TIMEOUT_MS || '1800000', 10);

        if (!apiKey && !isLoopbackHost(host) && !allowUnauthenticated) {
            console.error(
                `Refusing to listen on ${host} without authentication. ` +
                    'Set MCP_API_KEY, bind MCP_HTTP_HOST to a loopback address, ' +
                    'or set MCP_ALLOW_UNAUTHENTICATED=true if access is restricted elsewhere (e.g. a reverse proxy).'
            );
            process.exit(1);
        }

        await checkDatabaseAtStartup(true);
        startIdleSessionSweeper(idleTimeoutMs);

        if (apiKey) {
            app.use('/mcp', (req, res, next) => {
                const provided = extractApiKey(req.headers);
                if (!isValidApiKey(provided, apiKey)) {
                    res.setHeader('WWW-Authenticate', 'Bearer');
                    sendJsonRpcError(res, 401, -32001, 'Unauthorized: Invalid or missing API key');
                    return;
                }
                next();
            });
        }

        // Express body parser
        app.use(express.json());
        app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
            if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
                sendJsonRpcError(res, 400, -32700, 'Parse error: Invalid JSON');
                return;
            }
            next(err);
        });

        app.post('/mcp', async (req, res) => {
            const sessionId = getSessionId(req);
            try {
                if (sessionId) {
                    const existing = transports.get(sessionId);
                    if (!existing) {
                        sendJsonRpcError(res, 404, -32001, 'Session not found');
                        return;
                    }
                    touchSession(sessionId);
                    await existing.handleRequest(req, res, req.body);
                    return;
                }

                if (isInitializeRequest(req.body)) {
                    const httpTransport = new StreamableHTTPServerTransport({
                        sessionIdGenerator: () => randomUUID(),
                        onsessioninitialized: (sid) => {
                            transports.set(sid, httpTransport);
                            touchSession(sid);
                        },
                    });

                    httpTransport.onclose = () => {
                        const sid = httpTransport.sessionId;
                        if (sid) {
                            transports.delete(sid);
                            sessionLastSeen.delete(sid);
                        }
                    };

                    const sessionServer = createMcpServer();
                    await sessionServer.connect(httpTransport);
                    await httpTransport.handleRequest(req, res, req.body);
                    return;
                }

                sendJsonRpcError(res, 400, -32000, 'Bad Request: No valid session ID provided');
            } catch (error) {
                console.error('Error handling MCP POST request:', error);
                if (!res.headersSent) {
                    sendJsonRpcError(res, 500, -32603, 'Internal server error');
                }
            }
        });

        app.get('/mcp', handleSessionRequest);
        app.delete('/mcp', handleSessionRequest);

        app.listen(port, host, () => {
            console.error(`MCP Server running on http://${formatHostForUrl(host)}:${port}/mcp`);
            console.error(
                apiKey
                    ? 'HTTP API key authentication: enabled'
                    : 'HTTP API key authentication: disabled (set MCP_API_KEY to enable)'
            );
        });
    } else {
        // Default: stdio transport
        await checkDatabaseAtStartup(false);
        const server = createMcpServer();
        const stdioTransport = new StdioServerTransport();
        await server.connect(stdioTransport);
        console.error('MCP Server running on stdio');
    }
}

async function shutdown() {
    for (const [sid, transport] of transports.entries()) {
        try {
            await transport.close();
        } catch (error) {
            console.error(`Error closing transport for session ${sid}:`, error);
        }
    }
    transports.clear();
    sessionLastSeen.clear();
    await closePool();
    process.exit(0);
}

process.on('SIGINT', shutdown);

process.on('SIGTERM', shutdown);

main().catch((err) => {
    console.error('Fatal error starting MCP server:', err);
    process.exit(1);
});