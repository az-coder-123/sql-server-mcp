import { z } from 'zod';

import { listConstraints } from '../tools/constraintTools';
import { getProcedureDefinition } from '../tools/procedureDefinitionTools';
import { listSchemas } from '../tools/schemaManagementTools';
import { describeTable, getTableRelationships, listDatabases, listTables } from '../tools/schemaTools';
import { searchTables } from '../tools/searchTools';
import { getServerInfo } from '../tools/serverInfoTools';
import { listStoredProcedures } from '../tools/storedProcedureTools';
import { getViewDefinition } from '../tools/viewTools';
import { formatResult } from './formatResult';
import { tool, ToolDefinition } from './tool';

/** Schema and object exploration. */
export const explorationTools: ToolDefinition[] = [
    tool(
        'list_databases',
        { description: 'List all user-accessible databases on SQL Server instance' },
        async () => formatResult(await listDatabases())
    ),

    tool(
        'list_schemas',
        { description: 'List all schemas in database with table and view counts' },
        async () => formatResult(await listSchemas())
    ),

    tool(
        'list_tables',
        {
            description: 'List all tables and views in a database schema',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ schema }) => formatResult(await listTables(schema))
    ),

    tool(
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
    ),

    tool(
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
    ),

    tool(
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
    ),

    tool(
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
    ),

    tool(
        'list_constraints',
        {
            description: 'List all constraints (PK, FK, Unique, Check, Default) with their columns, for a table or all tables',
            inputSchema: z.object({
                tableName: z.string().optional().describe('Optional table name to filter constraints'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ tableName, schema }) => formatResult(await listConstraints(tableName, schema))
    ),

    tool(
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
    ),

    tool(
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
    ),

    tool(
        'get_server_info',
        { description: 'Get SQL Server information including version, edition, and status' },
        async () => formatResult(await getServerInfo())
    ),
];
