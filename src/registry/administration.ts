import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { backupDatabase, getBackupFileList, getBackupHeader, listBackups } from '../tools/backupTools';
import { createDatabase } from '../tools/createDatabaseTools';
import { checkDatabaseConnections, disconnectDatabaseUsers } from '../tools/databaseConnectionTools';
import { restoreDatabase } from '../tools/restoreTools';
import { killDatabaseSessions } from '../tools/sessionTools';
import { annotationsFor } from '../toolAnnotations';
import { formatResult } from './formatResult';

/** Backup, restore, database creation and sessions (several of these write: see toolAnnotations.ts). */
export function registerAdministrationTools(server: McpServer): void {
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
}
