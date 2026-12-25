import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { listConstraints } from '../tools/constraintTools';
import { getProcedureDefinition } from '../tools/procedureDefinitionTools';
import { listSchemas } from '../tools/schemaManagementTools';
import { describeTable, getTableRelationships, listDatabases, listTables } from '../tools/schemaTools';
import { searchTables } from '../tools/searchTools';
import { getServerInfo } from '../tools/serverInfoTools';
import { listStoredProcedures } from '../tools/storedProcedureTools';
import { getViewDefinition } from '../tools/viewTools';
import { annotationsFor } from '../toolAnnotations';
import { formatResult } from './formatResult';

/** Schema and object exploration. */
export function registerExplorationTools(server: McpServer): void {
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
        'get_server_info',
        { description: 'Get SQL Server information including version, edition, and status', annotations: annotationsFor('get_server_info') },
        async () => formatResult(await getServerInfo())
    );
}
