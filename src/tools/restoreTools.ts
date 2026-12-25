import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier, quoteNString } from '../utils/sqlQuote';
import { disconnectDatabaseUsers } from './databaseConnectionTools';
import { toolError } from '../utils/toolResult';

type Pool = Awaited<ReturnType<typeof getPool>>;

interface BackupFile {
    LogicalName: string;
    Type: string;
}

/** RESTORE statement; WITH always has STATS, so the clause is never empty. */
export function restoreStatement(
    databaseName: string,
    backupPath: string,
    files: BackupFile[],
    fileMoves: Record<string, string> | undefined,
    withReplace: boolean
): string {
    const moves = files
        .filter((file) => fileMoves?.[file.LogicalName])
        .map((file) => `MOVE ${quoteNString(file.LogicalName)} TO ${quoteNString(fileMoves![file.LogicalName])}`);
    const options = [...moves, ...(withReplace ? ['REPLACE'] : []), 'STATS = 10'];
    return `RESTORE DATABASE ${quoteIdentifier(databaseName)} FROM DISK = ${quoteNString(backupPath)} WITH ${options.join(', ')}`;
}

/** Leaves the database usable for others, also after a failed restore. */
async function resetMultiUser(pool: Pool, databaseName: string): Promise<void> {
    await pool
        .request()
        .query(`IF DB_ID(${quoteNString(databaseName)}) IS NOT NULL ALTER DATABASE ${quoteIdentifier(databaseName)} SET MULTI_USER`)
        .catch((resetErr: unknown) => {
            console.error(`Warning: Could not set '${databaseName}' back to MULTI_USER:`, resetErr);
        });
}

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
        if (autoDisconnect) {
            const disconnected = await disconnectDatabaseUsers(databaseName, 'SINGLE_USER', true);
            if (!disconnected.success) {
                // Continue anyway: the database might not exist yet
                console.error(`Warning: Could not disconnect users from '${databaseName}': ${disconnected.error?.message}`);
            }
        }

        const files = (await pool.request().query<BackupFile>(`RESTORE FILELISTONLY FROM DISK = ${quoteNString(backupPath)}`)).recordset;
        if (files.length === 0) {
            return toolError('EMPTY_BACKUP', 'The backup file contains no files to restore.', 'Verify the backup file is valid.');
        }
        try {
            await pool.request().query(restoreStatement(databaseName, backupPath, files, fileMoves, withReplace));
        } finally {
            if (autoDisconnect) {
                await resetMultiUser(pool, databaseName);
            }
        }
        return {
            success: true,
            data: {
                database: databaseName,
                backupPath,
                restoredFiles: files.map((f) => ({ logicalName: f.LogicalName, type: f.Type === 'D' ? 'Data' : 'Log' })),
                autoDisconnect,
                message: `Database '${databaseName}' restored successfully.`,
            },
        };
    } catch (err) {
        return mapSqlError(err, `RESTORE DATABASE [${databaseName}]`);
    }
}
