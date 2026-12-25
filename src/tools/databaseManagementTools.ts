import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier, quoteNString } from '../utils/sqlQuote';
import { toolError } from '../utils/toolResult';

const DATABASE_SQL = 'SELECT name, database_id, create_date, collation_name FROM sys.databases WHERE name = @dbName';

/** Object counts and data size of database `db` (already quoted). */
const statisticsSql = (db: string) => `
    SELECT
        (SELECT COUNT(*) FROM ${db}.sys.tables WHERE is_ms_shipped = 0) AS tables,
        (SELECT COUNT(*) FROM ${db}.sys.views WHERE is_ms_shipped = 0) AS views,
        (SELECT COUNT(*) FROM ${db}.sys.procedures WHERE type = 'P' AND is_ms_shipped = 0) AS storedProcedures,
        (SELECT COUNT(*) FROM ${db}.sys.objects WHERE type IN ('FN', 'IF', 'TF') AND is_ms_shipped = 0) AS functions,
        (SELECT SUM(CAST(used_pages AS BIGINT)) * 8.0 / 1024 FROM ${db}.sys.allocation_units) AS usedMB,
        (SELECT SUM(CAST(size AS BIGINT)) * 8.0 / 1024 FROM ${db}.sys.database_files WHERE type_desc = 'ROWS') AS totalMB`;

const schemasSql = (db: string) => `
    SELECT s.name AS schemaName, COUNT(t.object_id) AS tableCount
    FROM ${db}.sys.schemas s
    INNER JOIN ${db}.sys.tables t ON s.schema_id = t.schema_id AND t.is_ms_shipped = 0
    GROUP BY s.name
    ORDER BY s.name`;

const LAST_BACKUP_SQL = `
    SELECT TOP 1
        backup_finish_date AS lastBackupDate,
        CASE type
            WHEN 'D' THEN 'Full'
            WHEN 'I' THEN 'Differential'
            WHEN 'L' THEN 'Transaction Log'
        END AS backupType
    FROM msdb.dbo.backupset
    WHERE database_name = @dbName
    ORDER BY backup_finish_date DESC`;

interface StatisticsRow {
    tables: number;
    views: number;
    storedProcedures: number;
    functions: number;
    usedMB: number | null;
    totalMB: number | null;
}

const roundMB = (value: number | null | undefined) => Math.round(Number(value || 0) * 100) / 100;

/**
 * Get detailed summary of a database
 */
export async function getDatabaseSummary(databaseName: string): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const found = await pool.request().input('dbName', databaseName).query(DATABASE_SQL);
        if (found.recordset.length === 0) {
            return toolError(
                'DATABASE_NOT_FOUND',
                `Database '${databaseName}' does not exist.`,
                'Check the database name or use list_databases to see available databases.'
            );
        }
        const info = found.recordset[0];
        const db = quoteIdentifier(databaseName);
        const stats: Partial<StatisticsRow> = (await pool.request().query<StatisticsRow>(statisticsSql(db))).recordset[0] ?? {};
        const schemas = await pool.request().query(schemasSql(db));
        const backup = await pool.request().input('dbName', databaseName).query(LAST_BACKUP_SQL);
        return {
            success: true,
            data: {
                databaseName: info.name,
                databaseId: info.database_id,
                createdAt: info.create_date,
                collation: info.collation_name,
                statistics: {
                    tables: stats.tables ?? 0,
                    views: stats.views ?? 0,
                    storedProcedures: stats.storedProcedures ?? 0,
                    functions: stats.functions ?? 0,
                },
                size: { usedMB: roundMB(stats.usedMB), totalMB: roundMB(stats.totalMB) },
                schemas: schemas.recordset,
                lastBackup: backup.recordset[0] || null,
            },
        };
    } catch (err) {
        return mapSqlError(err, `Get database summary for ${databaseName}`);
    }
}

const tablesInDatabaseSql = (database: string) => `
    SELECT
        ${quoteNString(database)} AS databaseName,
        s.name AS tableSchema,
        t.name AS tableName,
        t.create_date AS createdAt,
        t.modify_date AS modifiedAt
    FROM ${quoteIdentifier(database)}.sys.tables t
    INNER JOIN ${quoteIdentifier(database)}.sys.schemas s ON t.schema_id = s.schema_id
    WHERE t.is_ms_shipped = 0
    ORDER BY s.name, t.name`;

/** One UNION ALL branch per online user database; names quoted with QUOTENAME. */
const TABLES_IN_ALL_DATABASES_SQL = `
    DECLARE @sql NVARCHAR(MAX) = N'';
    SELECT @sql = @sql + CASE WHEN @sql = N'' THEN N'' ELSE N' UNION ALL ' END +
        N'SELECT ' + QUOTENAME(d.name, '''') + N' AS databaseName, s.name AS tableSchema, t.name AS tableName, ' +
        N't.create_date AS createdAt, t.modify_date AS modifiedAt ' +
        N'FROM ' + QUOTENAME(d.name) + N'.sys.tables t ' +
        N'INNER JOIN ' + QUOTENAME(d.name) + N'.sys.schemas s ON t.schema_id = s.schema_id ' +
        N'WHERE t.is_ms_shipped = 0'
    FROM sys.databases d
    WHERE d.database_id > 4 AND d.state = 0;

    IF @sql <> N''
        EXEC sp_executesql @sql;`;

interface TableRow {
    databaseName: string;
    tableSchema: string;
    tableName: string;
    createdAt: Date;
    modifiedAt: Date;
}

/**
 * List all tables across all databases or in a specific database
 */
export async function listTablesAll(databaseFilter?: string): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const sql = databaseFilter ? tablesInDatabaseSql(databaseFilter) : TABLES_IN_ALL_DATABASES_SQL;
        const rows = (await pool.request().query<TableRow>(sql)).recordset ?? [];

        const databases: Record<string, Array<{ schema: string; name: string; createdAt: Date; modifiedAt: Date }>> = {};
        for (const row of rows) {
            (databases[row.databaseName] ??= []).push({
                schema: row.tableSchema,
                name: row.tableName,
                createdAt: row.createdAt,
                modifiedAt: row.modifiedAt,
            });
        }
        return { success: true, data: { filter: databaseFilter || 'All databases', totalTables: rows.length, databases } };
    } catch (err) {
        return mapSqlError(err, 'List tables across databases');
    }
}
