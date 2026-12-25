import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier, quoteNString } from '../utils/sqlQuote';

type SearchKind = 'tables' | 'columns' | 'procedures';

interface SearchHit {
    database: string;
    type: string;
    schema: string;
    objectName: string;
    detail?: string;
}

interface MatchRow {
    schemaName: string;
    objectName: string;
    tableName?: string;
}

const DATABASES_SQL = 'SELECT name FROM sys.databases WHERE database_id > 4 AND state = 0';

/** Per kind: catalog query in database `db` (already quoted) and how a row becomes a hit. */
const SEARCHES: Record<SearchKind, { sql: (db: string, pattern: string) => string; toHit: (row: MatchRow) => Omit<SearchHit, 'database'> }> = {
    tables: {
        sql: (db, pattern) => `
            SELECT s.name AS schemaName, t.name AS objectName
            FROM ${db}.sys.tables t
            INNER JOIN ${db}.sys.schemas s ON t.schema_id = s.schema_id
            WHERE t.name LIKE ${pattern} AND t.is_ms_shipped = 0`,
        toHit: (row) => ({ type: 'TABLE', schema: row.schemaName, objectName: row.objectName }),
    },
    columns: {
        sql: (db, pattern) => `
            SELECT s.name AS schemaName, t.name AS tableName, c.name AS objectName
            FROM ${db}.sys.columns c
            INNER JOIN ${db}.sys.tables t ON c.object_id = t.object_id
            INNER JOIN ${db}.sys.schemas s ON t.schema_id = s.schema_id
            WHERE c.name LIKE ${pattern} AND t.is_ms_shipped = 0`,
        toHit: (row) => ({
            type: 'COLUMN',
            schema: row.schemaName,
            objectName: `${row.tableName}.${row.objectName}`,
            detail: `Column in ${row.tableName}`,
        }),
    },
    procedures: {
        sql: (db, pattern) => `
            SELECT s.name AS schemaName, p.name AS objectName
            FROM ${db}.sys.procedures p
            INNER JOIN ${db}.sys.schemas s ON p.schema_id = s.schema_id
            WHERE p.name LIKE ${pattern} AND p.is_ms_shipped = 0`,
        toHit: (row) => ({ type: 'PROCEDURE', schema: row.schemaName, objectName: row.objectName }),
    },
};

/**
 * Search for tables/columns across all databases
 */
export async function searchAcrossDatabases(
    keyword: string,
    searchIn: SearchKind[] = ['tables', 'columns']
): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const pattern = quoteNString(`%${keyword}%`);
        const results: SearchHit[] = [];
        const databases = await pool.request().query<{ name: string }>(DATABASES_SQL);

        for (const { name } of databases.recordset) {
            for (const kind of searchIn) {
                try {
                    const rows = await pool.request().query<MatchRow>(SEARCHES[kind].sql(quoteIdentifier(name), pattern));
                    results.push(...rows.recordset.map((row) => ({ database: name, ...SEARCHES[kind].toHit(row) })));
                } catch {
                    // Skip databases we cannot access
                }
            }
        }
        return { success: true, data: { keyword, searchIn, totalResults: results.length, results } };
    } catch (err) {
        return mapSqlError(err, `Search for '${keyword}' across databases`);
    }
}
