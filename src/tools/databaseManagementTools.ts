import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier, quoteNString } from '../utils/sqlQuote';

/**
 * Get detailed summary of a database
 */
export async function getDatabaseSummary(databaseName: string): Promise<ToolResult> {
    try {
        const pool = await getPool();

        // Check database exists
        const dbCheck = await pool
            .request()
            .input('dbName', databaseName)
            .query('SELECT name, database_id, create_date, collation_name FROM sys.databases WHERE name = @dbName');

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

        const dbInfo = dbCheck.recordset[0];

        // Get table count
        const tableCountResult = await pool
            .request()
            .query(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(databaseName)}.sys.tables WHERE type = 'U' AND is_ms_shipped = 0`);

        // Get view count
        const viewCountResult = await pool
            .request()
            .query(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(databaseName)}.sys.views WHERE is_ms_shipped = 0`);

        // Get stored procedure count
        const spCountResult = await pool
            .request()
            .query(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(databaseName)}.sys.procedures WHERE type = 'P' AND is_ms_shipped = 0`);

        // Get function count
        const funcCountResult = await pool
            .request()
            .query(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(databaseName)}.sys.objects WHERE type IN ('FN', 'IF', 'TF') AND is_ms_shipped = 0`);

        // Get total size
        const sizeResult = await pool
            .request()
            .query(`
                SELECT 
                    SUM(CAST(FILEPROPERTY(name, 'SpaceUsed') AS BIGINT) * 8.0 / 1024) AS usedMB,
                    SUM(CAST(size AS BIGINT) * 8.0 / 1024) AS totalMB
                FROM ${quoteIdentifier(databaseName)}.sys.database_files
                WHERE type_desc = 'ROWS'
            `);

        // Get schemas
        const schemasResult = await pool
            .request()
            .query(`
                SELECT s.name AS schemaName, COUNT(t.object_id) AS tableCount
                FROM ${quoteIdentifier(databaseName)}.sys.schemas s
                LEFT JOIN ${quoteIdentifier(databaseName)}.sys.tables t ON s.schema_id = t.schema_id AND t.is_ms_shipped = 0
                WHERE s.principal_id = 1 OR s.name NOT IN ('sys', 'INFORMATION_SCHEMA')
                GROUP BY s.name
                HAVING COUNT(t.object_id) > 0
                ORDER BY s.name
            `);

        // Get last backup
        const backupResult = await pool
            .request()
            .input('dbName', databaseName)
            .query(`
                SELECT TOP 1
                    backup_finish_date AS lastBackupDate,
                    CASE type
                        WHEN 'D' THEN 'Full'
                        WHEN 'I' THEN 'Differential'
                        WHEN 'L' THEN 'Transaction Log'
                    END AS backupType
                FROM msdb.dbo.backupset
                WHERE database_name = @dbName
                ORDER BY backup_finish_date DESC
            `);

        const sizeInfo = sizeResult.recordset[0] || {};

        return {
            success: true,
            data: {
                databaseName: dbInfo.name,
                databaseId: dbInfo.database_id,
                createdAt: dbInfo.create_date,
                collation: dbInfo.collation_name,
                statistics: {
                    tables: tableCountResult.recordset[0].count,
                    views: viewCountResult.recordset[0].count,
                    storedProcedures: spCountResult.recordset[0].count,
                    functions: funcCountResult.recordset[0].count,
                },
                size: {
                    usedMB: Math.round((sizeInfo.usedMB || 0) * 100) / 100,
                    totalMB: Math.round((sizeInfo.totalMB || 0) * 100) / 100,
                },
                schemas: schemasResult.recordset,
                lastBackup: backupResult.recordset[0] || null,
            },
        };
    } catch (err) {
        return mapSqlError(err, `Get database summary for ${databaseName}`);
    }
}

/**
 * List all tables across all databases or in a specific database
 */
export async function listTablesAll(databaseFilter?: string): Promise<ToolResult> {
    try {
        const pool = await getPool();

        let query: string;
        if (databaseFilter) {
            // Query specific database
            query = `
                SELECT 
                    ${quoteNString(databaseFilter)} AS databaseName,
                    s.name AS tableSchema,
                    t.name AS tableName,
                    t.create_date AS createdAt,
                    t.modify_date AS modifiedAt
                FROM ${quoteIdentifier(databaseFilter)}.sys.tables t
                INNER JOIN ${quoteIdentifier(databaseFilter)}.sys.schemas s ON t.schema_id = s.schema_id
                WHERE t.is_ms_shipped = 0
                ORDER BY s.name, t.name
            `;
        } else {
            // Query all user databases
            query = `
                DECLARE @sql NVARCHAR(MAX) = '';
                SELECT @sql = @sql + 
                    'SELECT ''' + d.name + ''' AS databaseName, s.name AS tableSchema, t.name AS tableName, ' +
                    't.create_date AS createdAt, t.modify_date AS modifiedAt ' +
                    'FROM [' + d.name + '].sys.tables t ' +
                    'INNER JOIN [' + d.name + '].sys.schemas s ON t.schema_id = s.schema_id ' +
                    'WHERE t.is_ms_shipped = 0 UNION ALL '
                FROM sys.databases d
                WHERE d.database_id > 4 AND d.state = 0;
                
                IF @sql <> ''
                BEGIN
                    SET @sql = LEFT(@sql, LEN(@sql) - 10); -- Remove last UNION ALL
                    EXEC sp_executesql @sql;
                END
            `;
        }

        const result = await pool.request().query(query);

        // Group by database
        const grouped: Record<string, Array<{ schema: string; name: string; createdAt: Date; modifiedAt: Date }>> = {};
        for (const row of result.recordset) {
            if (!grouped[row.databaseName]) {
                grouped[row.databaseName] = [];
            }
            grouped[row.databaseName].push({
                schema: row.tableSchema,
                name: row.tableName,
                createdAt: row.createdAt,
                modifiedAt: row.modifiedAt,
            });
        }

        return {
            success: true,
            data: {
                filter: databaseFilter || 'All databases',
                totalTables: result.recordset.length,
                databases: grouped,
            },
        };
    } catch (err) {
        return mapSqlError(err, 'List tables across databases');
    }
}

/**
 * Search for tables/columns across all databases
 */
export async function searchAcrossDatabases(
    keyword: string,
    searchIn: ('tables' | 'columns' | 'procedures')[] = ['tables', 'columns']
): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const results: Array<{ database: string; type: string; schema: string; objectName: string; detail?: string }> = [];

        // Get all user databases
        const dbResult = await pool.request().query(`
            SELECT name FROM sys.databases WHERE database_id > 4 AND state = 0
        `);

        for (const db of dbResult.recordset) {
            const dbName = db.name;

            // Search tables
            if (searchIn.includes('tables')) {
                try {
                    const tableResult = await pool.request().query(`
                        SELECT s.name AS schemaName, t.name AS tableName
                        FROM ${quoteIdentifier(dbName)}.sys.tables t
                        INNER JOIN ${quoteIdentifier(dbName)}.sys.schemas s ON t.schema_id = s.schema_id
                        WHERE t.name LIKE ${quoteNString(`%${keyword}%`)} AND t.is_ms_shipped = 0
                    `);
                    for (const row of tableResult.recordset) {
                        results.push({
                            database: dbName,
                            type: 'TABLE',
                            schema: row.schemaName,
                            objectName: row.tableName,
                        });
                    }
                } catch {
                    // Skip databases we can't access
                }
            }

            // Search columns
            if (searchIn.includes('columns')) {
                try {
                    const columnResult = await pool.request().query(`
                        SELECT s.name AS schemaName, t.name AS tableName, c.name AS columnName
                        FROM ${quoteIdentifier(dbName)}.sys.columns c
                        INNER JOIN ${quoteIdentifier(dbName)}.sys.tables t ON c.object_id = t.object_id
                        INNER JOIN ${quoteIdentifier(dbName)}.sys.schemas s ON t.schema_id = s.schema_id
                        WHERE c.name LIKE ${quoteNString(`%${keyword}%`)} AND t.is_ms_shipped = 0
                    `);
                    for (const row of columnResult.recordset) {
                        results.push({
                            database: dbName,
                            type: 'COLUMN',
                            schema: row.schemaName,
                            objectName: `${row.tableName}.${row.columnName}`,
                            detail: `Column in ${row.tableName}`,
                        });
                    }
                } catch {
                    // Skip databases we can't access
                }
            }

            // Search procedures
            if (searchIn.includes('procedures')) {
                try {
                    const procResult = await pool.request().query(`
                        SELECT s.name AS schemaName, p.name AS procName
                        FROM ${quoteIdentifier(dbName)}.sys.procedures p
                        INNER JOIN ${quoteIdentifier(dbName)}.sys.schemas s ON p.schema_id = s.schema_id
                        WHERE p.name LIKE ${quoteNString(`%${keyword}%`)} AND p.is_ms_shipped = 0
                    `);
                    for (const row of procResult.recordset) {
                        results.push({
                            database: dbName,
                            type: 'PROCEDURE',
                            schema: row.schemaName,
                            objectName: row.procName,
                        });
                    }
                } catch {
                    // Skip databases we can't access
                }
            }
        }

        return {
            success: true,
            data: {
                keyword,
                searchIn,
                totalResults: results.length,
                results,
            },
        };
    } catch (err) {
        return mapSqlError(err, `Search for '${keyword}' across databases`);
    }
}