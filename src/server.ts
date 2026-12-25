import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { invalidateCache } from './cache/schemaCache';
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
import { annotationsFor } from './toolAnnotations';

export const SERVER_NAME = 'sql-server-mcp';
export const SERVER_VERSION = '1.0.0';

const SERVER_INSTRUCTIONS = [
    'Tools for exploring and analysing a Microsoft SQL Server instance.',
    'Start with list_databases, list_tables and describe_table before writing queries;',
    'use execute_read_query only for SELECT statements (results are row-limited).',
    'Tools annotated destructiveHint=true (restore_database, backup_database, disconnect_database_users,',
    'kill_database_sessions) change server state: confirm with the user before calling them.',
].join(' ');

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

export function createMcpServer(): McpServer {
    const server = new McpServer(
        {
            name: SERVER_NAME,
            version: SERVER_VERSION,
        },
        {
            capabilities: {
                tools: {},
            },
            instructions: SERVER_INSTRUCTIONS,
        }
    );

    // --- Register Tools ---

    server.registerTool(
        'list_databases',
        { description: 'List all user-accessible databases on SQL Server instance', annotations: annotationsFor('list_databases') },
        async () => formatResult(await listDatabases())
    );

    server.registerTool(
        'list_schemas',
        { description: 'List all schemas in database with table and view counts', annotations: annotationsFor('list_schemas') },
        async () => formatResult(await listSchemas())
    );

    server.registerTool(
        'list_tables',
        {
            annotations: annotationsFor('list_tables'),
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
            annotations: annotationsFor('describe_table'),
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
            annotations: annotationsFor('get_table_relationships'),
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
            annotations: annotationsFor('search_tables'),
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
            annotations: annotationsFor('execute_read_query'),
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
            annotations: annotationsFor('get_table_statistics'),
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
            annotations: annotationsFor('get_table_indexes'),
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
            annotations: annotationsFor('analyze_table'),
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
            annotations: annotationsFor('list_stored_procedures'),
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
            annotations: annotationsFor('export_table_data'),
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
                    .int()
                    .positive()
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
            annotations: annotationsFor('get_view_definition'),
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
            annotations: annotationsFor('list_constraints'),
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
        { description: 'Get SQL Server information including version, edition, and status', annotations: annotationsFor('get_server_info') },
        async () => formatResult(await getServerInfo())
    );

    server.registerTool(
        'get_procedure_definition',
        {
            annotations: annotationsFor('get_procedure_definition'),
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
        { description: 'List all database users and their roles', annotations: annotationsFor('list_users') },
        async () => formatResult(await listUsers())
    );

    server.registerTool(
        'get_user_permissions',
        {
            annotations: annotationsFor('get_user_permissions'),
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
            annotations: annotationsFor('get_column_distribution'),
            description: 'Get detailed distribution statistics for a specific column',
            inputSchema: z.object({
                tableName: z.string().describe('Name of the table'),
                columnName: z.string().describe('Name of the column'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                topN: z.number().int().positive().optional().describe('Number of top values to return (default: 20)'),
                includeHistogram: z.boolean().optional().describe('Include histogram analysis (default: false)'),
            }),
        },
        async ({ tableName, columnName, schema, topN, includeHistogram }) =>
            formatResult(await getColumnDistribution(tableName, columnName, schema, topN, includeHistogram))
    );

    server.registerTool(
        'get_table_dependencies',
        {
            annotations: annotationsFor('get_table_dependencies'),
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
            annotations: annotationsFor('get_column_usage'),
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
            annotations: annotationsFor('validate_data_integrity'),
            description:
                'Validate data integrity for a table: orphan rows under untrusted or disabled foreign keys, fully duplicated rows, NULL counts in nullable columns',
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
            annotations: annotationsFor('get_data_profile'),
            description: 'Get comprehensive data profile for a table including quality metrics',
            inputSchema: z.object({
                tableName: z.string().describe('Name of the table'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                sampleSize: z.number().int().positive().optional().describe('Number of rows to sample (default: 10000)'),
            }),
        },
        async ({ tableName, schema, sampleSize }) =>
            formatResult(await getDataProfile(tableName, schema, sampleSize))
    );

    server.registerTool(
        'generate_schema_documentation',
        {
            annotations: annotationsFor('generate_schema_documentation'),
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
            annotations: annotationsFor('create_entity_relationship_diagram'),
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
            annotations: annotationsFor('generate_api_documentation'),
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
            annotations: annotationsFor('create_migration_scripts'),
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
            annotations: annotationsFor('compare_schemas'),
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
        { description: 'Clear the schema metadata cache to force fresh data from the database', annotations: annotationsFor('clear_cache') },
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
            annotations: annotationsFor('backup_database'),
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
            annotations: annotationsFor('restore_database'),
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
            annotations: annotationsFor('get_backup_file_list'),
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
            annotations: annotationsFor('get_backup_header'),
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
            annotations: annotationsFor('list_backups'),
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
            annotations: annotationsFor('create_database'),
            description: 'Create a new SQL Server database with specified options',
            inputSchema: z.object({
                databaseName: z.string().describe('Name of the database to create'),
                collation: z.string().optional().describe('Collation for the database (default: server default)'),
                initialSizeMB: z.number().int().positive().optional().describe('Initial size in MB (default: server default)'),
                maxSizeMB: z.number().int().positive().optional().describe('Maximum size in MB (default: UNLIMITED)'),
                fileGrowthMB: z.number().int().positive().optional().describe('File growth increment in MB (default: 256)'),
            }),
        },
        async ({ databaseName, collation, initialSizeMB, maxSizeMB, fileGrowthMB }) =>
            formatResult(await createDatabase(databaseName, collation, initialSizeMB, maxSizeMB, fileGrowthMB))
    );

    // --- Database Management Tools ---

    server.registerTool(
        'get_database_summary',
        {
            annotations: annotationsFor('get_database_summary'),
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
            annotations: annotationsFor('list_tables_all'),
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
            annotations: annotationsFor('search_across_databases'),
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
            annotations: annotationsFor('suggest_index_optimizations'),
            description: 'Analyze and suggest index improvements including missing, unused, and fragmented indexes',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                topN: z.number().int().positive().optional().describe('Number of recommendations to return (default: 10)'),
            }),
        },
        async ({ schema, topN }) => formatResult(await suggestIndexOptimizations(schema, topN))
    );

    server.registerTool(
        'analyze_query_performance',
        {
            annotations: annotationsFor('analyze_query_performance'),
            description: 'Analyze query performance using execution statistics DMVs to find slow queries and bottlenecks',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                topN: z.number().int().positive().optional().describe('Number of results to return (default: 10)'),
            }),
        },
        async ({ schema, topN }) => formatResult(await analyzeQueryPerformance(schema, topN))
    );

    server.registerTool(
        'detect_circular_dependencies',
        {
            annotations: annotationsFor('detect_circular_dependencies'),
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
            annotations: annotationsFor('analyze_normalization_level'),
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
            annotations: annotationsFor('analyze_schema_change_impact'),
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
            annotations: annotationsFor('find_unused_stored_procedures'),
            description: 'Find stored procedures that are not executed recently or never executed',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                unusedDays: z.number().int().positive().optional().describe('Number of days to consider as unused (default: 30)'),
            }),
        },
        async ({ schema, unusedDays }) => formatResult(await findUnusedStoredProcedures(schema, unusedDays))
    );

    server.registerTool(
        'list_triggers',
        {
            annotations: annotationsFor('list_triggers'),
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
            annotations: annotationsFor('audit_user_permissions'),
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
            annotations: annotationsFor('check_database_connections'),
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
            annotations: annotationsFor('disconnect_database_users'),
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
            annotations: annotationsFor('kill_database_sessions'),
            description: 'Kill specific sessions connected to a database',
            inputSchema: z.object({
                databaseName: z.string().describe('Database name'),
                sessionIds: z.array(z.number().int().positive()).optional().describe('Specific session IDs to kill (default: all sessions)'),
            }),
        },
        async ({ databaseName, sessionIds }) => formatResult(await killDatabaseSessions(databaseName, sessionIds))
    );

    return server;
}
