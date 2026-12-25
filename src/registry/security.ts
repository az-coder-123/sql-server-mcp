import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { searchAcrossDatabases } from '../tools/crossDatabaseSearchTools';
import { getDatabaseSummary, listTablesAll } from '../tools/databaseManagementTools';
import { auditUserPermissions } from '../tools/permissionAuditTools';
import { getUserPermissions, listUsers } from '../tools/userTools';
import { annotationsFor } from '../toolAnnotations';
import { formatResult } from './formatResult';

/** Users, permissions and cross-database overview. */
export function registerSecurityTools(server: McpServer): void {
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
}
