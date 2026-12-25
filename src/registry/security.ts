import { z } from 'zod';

import { searchAcrossDatabases } from '../tools/crossDatabaseSearchTools';
import { getDatabaseSummary, listTablesAll } from '../tools/databaseManagementTools';
import { auditUserPermissions } from '../tools/permissionAuditTools';
import { getUserPermissions, listUsers } from '../tools/userTools';
import { formatResult } from './formatResult';
import { tool, ToolDefinition } from './tool';

/** Users, permissions and cross-database overview. */
export const securityTools: ToolDefinition[] = [
    tool(
        'list_users',
        { description: 'List all database users and their roles' },
        async () => formatResult(await listUsers())
    ),

    tool(
        'get_user_permissions',
        {
            description: 'Get the permissions granted or denied to a user directly (not those inherited through roles)',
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
    ),

    tool(
        'audit_user_permissions',
        {
            description: 'Audit user permissions for security analysis and compliance',
            inputSchema: z.object({
                userName: z.string().optional().describe('Specific user to audit (default: all users)'),
            }),
        },
        async ({ userName }) => formatResult(await auditUserPermissions(userName))
    ),

    tool(
        'get_database_summary',
        {
            description: 'Get comprehensive summary of a database including statistics, size, schemas, and last backup',
            inputSchema: z.object({
                databaseName: z.string().describe('Name of the database'),
            }),
        },
        async ({ databaseName }) => formatResult(await getDatabaseSummary(databaseName))
    ),

    tool(
        'list_tables_all',
        {
            description: 'List all tables across all databases or in a specific database',
            inputSchema: z.object({
                databaseFilter: z.string().optional().describe('Filter by database name (default: all databases)'),
            }),
        },
        async ({ databaseFilter }) => formatResult(await listTablesAll(databaseFilter))
    ),

    tool(
        'search_across_databases',
        {
            description: 'Search for tables, columns, or procedures across all databases by keyword',
            inputSchema: z.object({
                keyword: z.string().describe('Search keyword'),
                searchIn: z.array(z.enum(['tables', 'columns', 'procedures'])).optional().describe('Where to search (default: tables and columns)'),
            }),
        },
        async ({ keyword, searchIn }) => formatResult(await searchAcrossDatabases(keyword, searchIn))
    ),
];
