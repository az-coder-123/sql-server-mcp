import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier, quoteNString } from '../utils/sqlQuote';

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
