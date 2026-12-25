import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier, quoteNString } from '../utils/sqlQuote';
import { disconnectDatabaseUsers } from './databaseConnectionTools';

/**
 * Restore a database from a .bak file
 */
export async function restoreDatabase(
    databaseName: string,
    backupPath: string,
    fileMoves?: Record<string, string>,
    withReplace: boolean = false,
    autoDisconnect: boolean = false
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        // Auto disconnect users if requested
        if (autoDisconnect) {
            const disconnectResult = await disconnectDatabaseUsers(databaseName, 'SINGLE_USER', true);
            if (!disconnectResult.success) {
                // Continue anyway - database might not exist yet
                console.error(`Warning: Could not disconnect users from '${databaseName}': ${disconnectResult.error?.message}`);
            }
        }

        // Get file list from backup
        const fileListResult = await pool
            .request()
            .query(`RESTORE FILELISTONLY FROM DISK = ${quoteNString(backupPath)}`);

        if (fileListResult.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'EMPTY_BACKUP',
                    message: 'The backup file contains no files to restore.',
                    suggestion: 'Verify the backup file is valid.',
                },
            };
        }

        // Build MOVE clauses
        const moveClauses: string[] = [];
        for (const file of fileListResult.recordset) {
            const logicalName = file.LogicalName;
            const targetPath = fileMoves?.[logicalName];

            if (targetPath) {
                moveClauses.push(`MOVE ${quoteNString(logicalName)} TO ${quoteNString(targetPath)}`);
            }
        }

        // Build RESTORE command. WITH always has at least STATS, so the clause is never malformed.
        const withOptions = [...moveClauses, ...(withReplace ? ['REPLACE'] : []), 'STATS = 10'];
        const restoreCommand =
            `RESTORE DATABASE ${quoteIdentifier(databaseName)} FROM DISK = ${quoteNString(backupPath)} WITH ${withOptions.join(', ')}`;

        try {
            await pool.request().query(restoreCommand);
        } finally {
            // Leave the database usable for others even when the restore fails.
            if (autoDisconnect) {
                await pool
                    .request()
                    .query(`IF DB_ID(${quoteNString(databaseName)}) IS NOT NULL ALTER DATABASE ${quoteIdentifier(databaseName)} SET MULTI_USER`)
                    .catch((resetErr: unknown) => {
                        console.error(`Warning: Could not set '${databaseName}' back to MULTI_USER:`, resetErr);
                    });
            }
        }

        return {
            success: true,
            data: {
                database: databaseName,
                backupPath,
                restoredFiles: fileListResult.recordset.map((f: Record<string, unknown>) => ({
                    logicalName: f.LogicalName,
                    type: f.Type === 'D' ? 'Data' : 'Log',
                })),
                autoDisconnect,
                message: `Database '${databaseName}' restored successfully.`,
            },
        };
    } catch (err) {
        return mapSqlError(err, `RESTORE DATABASE [${databaseName}]`);
    }
}
