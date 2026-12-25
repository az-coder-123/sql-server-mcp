import { getPool } from '../config/database';
import {
    ColumnAnalysis,
    TableAnalysis,
    ToolResult,
    ValueCount,
} from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * Analyze a table to get distribution of values and statistics for each column
 * @param tableName Name of the table
 * @param schema Schema name (default: dbo)
 */
export async function analyzeTable(
    tableName: string,
    schema?: string
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        // Get row count first
        const rowCountResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{ RowCount: number }>(`
            SELECT COUNT(*) AS [RowCount]
            FROM [${schemaName}].[${tableName}]
        `);

        const rowCount = rowCountResult.recordset[0].RowCount;

        // Get column information
        const columnsResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{ ColumnName: string; DataType: string }>(`
            SELECT COLUMN_NAME AS ColumnName, DATA_TYPE AS DataType
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = @schema AND TABLE_NAME = @table
            ORDER BY ORDINAL_POSITION
        `);

        if (columnsResult.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'TABLE_NOT_FOUND',
                    message: `Table "${schemaName}.${tableName}" not found.`,
                    suggestion: 'Use the "list_tables" tool to see available tables.',
                },
            };
        }

        const columnAnalyses: ColumnAnalysis[] = [];

        // Analyze each column
        for (const column of columnsResult.recordset) {
            const columnName = column.ColumnName;
            const dataType = column.DataType;

            // Get null count
            const nullResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .input('column', columnName)
                .query<{ NullCount: number }>(`
                SELECT COUNT(*) AS NullCount
                FROM [${schemaName}].[${tableName}]
                WHERE [${columnName}] IS NULL
            `);

            const nullCount = nullResult.recordset[0].NullCount;
            const nullPercentage =
                rowCount > 0 ? (nullCount / rowCount) * 100 : 0;

            // Get distinct count
            const distinctResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .input('column', columnName)
                .query<{ DistinctCount: number }>(`
                SELECT COUNT(DISTINCT [${columnName}]) AS DistinctCount
                FROM [${schemaName}].[${tableName}]
                WHERE [${columnName}] IS NOT NULL
            `);

            const distinctCount = distinctResult.recordset[0].DistinctCount;

            // Get top 10 values
            const topValuesResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .input('column', columnName)
                .query<{ Value: string | null; Count: number }>(`
                SELECT TOP 10
                    CAST([${columnName}] AS NVARCHAR(MAX)) AS Value,
                    COUNT(*) AS Count
                FROM [${schemaName}].[${tableName}]
                WHERE [${columnName}] IS NOT NULL
                GROUP BY [${columnName}]
                ORDER BY Count DESC, Value
            `);

            const topValues: ValueCount[] = topValuesResult.recordset.map(
                (row) => ({
                    value: row.Value ?? 'NULL',
                    count: row.Count,
                })
            );

            columnAnalyses.push({
                name: columnName,
                dataType: dataType,
                nullCount: nullCount,
                nullPercentage: parseFloat(nullPercentage.toFixed(2)),
                distinctCount: distinctCount,
                topValues: topValues,
            });
        }

        const data: TableAnalysis = {
            schema: schemaName,
            name: tableName,
            rowCount: rowCount,
            columnAnalysis: columnAnalyses,
        };

        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}