import { ConnectionPool } from 'mssql';
import { getPool } from '../config/database';
import { ColumnAnalysis, TableAnalysis, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier } from '../utils/sqlQuote';
import { toolError } from '../utils/toolResult';

const COLUMNS_SQL = `
    SELECT COLUMN_NAME AS ColumnName, DATA_TYPE AS DataType
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = @schema AND TABLE_NAME = @table
    ORDER BY ORDINAL_POSITION`;

/** Types that COUNT(DISTINCT) and GROUP BY reject. */
const NOT_COMPARABLE = new Set(['text', 'ntext', 'image', 'xml', 'geography', 'geometry']);

/**
 * Null count, distinct count and top 10 values of one column. Names are inlined
 * with quoteIdentifier after the caller has read them from the catalog.
 */
async function analyzeColumn(
    pool: ConnectionPool,
    table: string,
    column: { ColumnName: string; DataType: string },
    rowCount: number
): Promise<ColumnAnalysis> {
    const col = quoteIdentifier(column.ColumnName);
    const comparable = !NOT_COMPARABLE.has(column.DataType.toLowerCase());
    const counts = await pool.request().query<{ NullCount: number; DistinctCount: number | null }>(`
        SELECT
            SUM(CASE WHEN ${col} IS NULL THEN 1 ELSE 0 END) AS NullCount,
            ${comparable ? `COUNT(DISTINCT ${col})` : 'NULL'} AS DistinctCount
        FROM ${table}`);
    const top = comparable
        ? await pool.request().query<{ Value: string | null; Count: number }>(`
        SELECT TOP 10 CAST(${col} AS NVARCHAR(MAX)) AS Value, COUNT(*) AS Count
        FROM ${table}
        WHERE ${col} IS NOT NULL
        GROUP BY ${col}
        ORDER BY Count DESC, Value`)
        : { recordset: [] };

    const nullCount = counts.recordset[0]?.NullCount ?? 0;
    return {
        name: column.ColumnName,
        dataType: column.DataType,
        nullCount,
        nullPercentage: rowCount > 0 ? parseFloat(((nullCount / rowCount) * 100).toFixed(2)) : 0,
        distinctCount: counts.recordset[0]?.DistinctCount ?? null,
        topValues: top.recordset.map((row) => ({ value: row.Value ?? 'NULL', count: row.Count })),
    };
}

/**
 * Analyze a table to get distribution of values and statistics for each column
 * @param tableName Name of the table
 * @param schema Schema name (default: dbo)
 */
export async function analyzeTable(tableName: string, schema?: string): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();
        const columns = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{ ColumnName: string; DataType: string }>(COLUMNS_SQL);
        if (columns.recordset.length === 0) {
            return toolError('TABLE_NOT_FOUND', `Table "${schemaName}.${tableName}" not found.`, 'Use the "list_tables" tool to see available tables.');
        }

        const table = `${quoteIdentifier(schemaName)}.${quoteIdentifier(tableName)}`;
        const rowCount = (await pool.request().query<{ RowCount: number }>(`SELECT COUNT_BIG(*) AS [RowCount] FROM ${table}`))
            .recordset[0].RowCount;
        const columnAnalysis: ColumnAnalysis[] = [];
        for (const column of columns.recordset) {
            columnAnalysis.push(await analyzeColumn(pool, table, column, Number(rowCount)));
        }
        const data: TableAnalysis = { schema: schemaName, name: tableName, rowCount: Number(rowCount), columnAnalysis };
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}
