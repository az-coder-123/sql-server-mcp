import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * Backup a SQL Server database to a .bak file
 */
export async function backupDatabase(
    databaseName: string,
    backupPath: string,
    backupType: 'FULL' | 'DIFFERENTIAL' = 'FULL',
    description?: string
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        // Validate database exists
        const dbCheck = await pool
            .request()
            .input('dbName', databaseName)
            .query('SELECT name FROM sys.databases WHERE name = @dbName');

        if (dbCheck.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'DATABASE_NOT_FOUND',
                    message: `Database '${databaseName}' does not exist.`,
                    suggestion: 'Check the database name or use list_databases to see available databases.',
                },
            };
        }

        // Build BACKUP command
        const backupCommand = backupType === 'FULL'
            ? `BACKUP DATABASE [${databaseName}] TO DISK = '${backupPath}' WITH FORMAT, COMPRESSION`
            : `BACKUP DATABASE [${databaseName}] TO DISK = '${backupPath}' WITH DIFFERENTIAL, FORMAT, COMPRESSION`;

        const finalCommand = description
            ? `${backupCommand}, NAME = '${description}'`
            : backupCommand;

        // Execute backup
        await pool.request().query(finalCommand);

        return {
            success: true,
            data: {
                database: databaseName,
                backupPath,
                backupType,
                message: `Database '${databaseName}' backed up successfully.`,
            },
        };
    } catch (err) {
        return mapSqlError(err, `BACKUP DATABASE [${databaseName}]`);
    }
}

/**
 * Get file list from a backup file (RESTORE FILELISTONLY)
 */
export async function getBackupFileList(backupPath: string): Promise<ToolResult> {
    try {
        const pool = await getPool();

        const result = await pool
            .request()
            .query(`RESTORE FILELISTONLY FROM DISK = '${backupPath}'`);

        const files = result.recordset.map((row: Record<string, unknown>) => ({
            logicalName: row.LogicalName,
            physicalName: row.PhysicalName,
            type: row.Type === 'D' ? 'Data' : row.Type === 'L' ? 'Log' : row.Type,
            fileSizeMB: typeof row.Size === 'number' ? Math.round(row.Size / 1024 / 1024 * 100) / 100 : null,
        }));

        return {
            success: true,
            data: {
                backupPath,
                files,
            },
        };
    } catch (err) {
        return mapSqlError(err, `RESTORE FILELISTONLY FROM DISK = '${backupPath}'`);
    }
}

/**
 * Get backup header info (RESTORE HEADERONLY)
 */
export async function getBackupHeader(backupPath: string): Promise<ToolResult> {
    try {
        const pool = await getPool();

        const result = await pool
            .request()
            .query(`RESTORE HEADERONLY FROM DISK = '${backupPath}'`);

        if (result.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'NO_BACKUP_FOUND',
                    message: 'No backup sets found in the specified file.',
                    suggestion: 'Verify the backup file path is correct.',
                },
            };
        }

        const backups = result.recordset.map((row: Record<string, unknown>) => ({
            backupName: row.BackupName,
            databaseName: row.DatabaseName,
            backupType: row.BackupType === 1 ? 'Full' : row.BackupType === 5 ? 'Differential' : row.BackupType === 2 ? 'Transaction Log' : String(row.BackupType),
            backupStartDate: row.BackupStartDate,
            backupFinishDate: row.BackupFinishDate,
            serverName: row.ServerName,
            softwareVersion: `${row.SoftwareVersionMajor}.${row.SoftwareVersionMinor}`,
            compatibilityLevel: row.CompatibilityLevel,
        }));

        return {
            success: true,
            data: {
                backupPath,
                backupSets: backups,
            },
        };
    } catch (err) {
        return mapSqlError(err, `RESTORE HEADERONLY FROM DISK = '${backupPath}'`);
    }
}

/**
 * Restore a database from a .bak file
 */
export async function restoreDatabase(
    databaseName: string,
    backupPath: string,
    fileMoves?: Record<string, string>,
    withReplace: boolean = false
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        // Get file list from backup
        const fileListResult = await pool
            .request()
            .query(`RESTORE FILELISTONLY FROM DISK = '${backupPath}'`);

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
                moveClauses.push(`MOVE '${logicalName}' TO '${targetPath}'`);
            }
        }

        // Build RESTORE command
        let restoreCommand = `RESTORE DATABASE [${databaseName}] FROM DISK = '${backupPath}'`;

        if (moveClauses.length > 0) {
            restoreCommand += ` WITH ${moveClauses.join(', ')}`;
        }

        if (withReplace) {
            restoreCommand += moveClauses.length > 0 ? ', REPLACE' : ' WITH REPLACE';
        }

        restoreCommand += ', STATS = 10';

        // Execute restore
        await pool.request().query(restoreCommand);

        return {
            success: true,
            data: {
                database: databaseName,
                backupPath,
                restoredFiles: fileListResult.recordset.map((f: Record<string, unknown>) => ({
                    logicalName: f.LogicalName,
                    type: f.Type === 'D' ? 'Data' : 'Log',
                })),
                message: `Database '${databaseName}' restored successfully.`,
            },
        };
    } catch (err) {
        return mapSqlError(err, `RESTORE DATABASE [${databaseName}]`);
    }
}

/**
 * List all backup devices and recent backups for a database
 */
export async function listBackups(databaseName?: string): Promise<ToolResult> {
    try {
        const pool = await getPool();

        let query = `
            SELECT TOP 50
                bs.database_name AS databaseName,
                bs.backup_set_id AS backupSetId,
                CASE bs.type
                    WHEN 'D' THEN 'Full'
                    WHEN 'I' THEN 'Differential'
                    WHEN 'L' THEN 'Transaction Log'
                    ELSE bs.type
                END AS backupType,
                bs.backup_start_date AS backupStartDate,
                bs.backup_finish_date AS backupFinishDate,
                ROUND(bs.backup_size / 1024 / 1024, 2) AS backupSizeMB,
                ROUND(bs.compressed_backup_size / 1024 / 1024, 2) AS compressedSizeMB,
                bmf.physical_device_name AS physicalDeviceName,
                bs.name AS backupName,
                bs.description AS description
            FROM msdb.dbo.backupset bs
            INNER JOIN msdb.dbo.backupmediafamily bmf 
                ON bs.media_set_id = bmf.media_set_id
        `;

        if (databaseName) {
            query += ` WHERE bs.database_name = @dbName`;
        }

        query += ` ORDER BY bs.backup_start_date DESC`;

        const request = pool.request();
        if (databaseName) {
            request.input('dbName', databaseName);
        }

        const result = await request.query(query);

        return {
            success: true,
            data: {
                databaseFilter: databaseName || 'All databases',
                backups: result.recordset,
                totalCount: result.recordset.length,
            },
        };
    } catch (err) {
        return mapSqlError(err, 'Query backup history');
    }
}