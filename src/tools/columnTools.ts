import { getPool } from '../config/database';
import {
    ColumnDistribution,
    NumericStats,
    PatternMatch,
    StringStats,
    ToolResult,
    ValueCount,
} from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * Get detailed distribution statistics for a specific column
 * @param tableName Name of the table
 * @param columnName Name of the column
 * @param schema Schema name (default: dbo)
 * @param topN Number of top values to return (default: 20)
 * @param includeHistogram Include histogram analysis (default: false)
 */
export async function getColumnDistribution(
    tableName: string,
    columnName: string,
    schema?: string,
    topN: number = 20,
    includeHistogram: boolean = false
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        // Verify table and column exist
        const verifyResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .input('column', columnName)
            .query<{ DataType: string; IsNullable: boolean }>(`
            SELECT
                TYPE_NAME(c.user_type_id) AS DataType,
                c.is_nullable AS IsNullable
            FROM sys.columns c
            INNER JOIN sys.tables t ON c.object_id = t.object_id
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema AND t.name = @table AND c.name = @column
        `);

        if (verifyResult.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'COLUMN_NOT_FOUND',
                    message: `Column "${schemaName}.${tableName}.${columnName}" not found.`,
                    suggestion: 'Use the "describe_table" tool to see available columns.',
                },
            };
        }

        const dataType = verifyResult.recordset[0].DataType;

        // Get basic statistics
        const statsResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .input('column', columnName)
            .input('topN', topN)
            .query<{
                TotalRows: number;
                NullCount: number;
                NullPercentage: number;
                DistinctCount: number;
            }>(`
            SELECT
                COUNT(*) AS TotalRows,
                SUM(CASE WHEN [@column] IS NULL THEN 1 ELSE 0 END) AS NullCount,
                (CAST(SUM(CASE WHEN [@column] IS NULL THEN 1 ELSE 0 END) AS FLOAT) / COUNT(*) * 100) AS NullPercentage,
                COUNT(DISTINCT [@column]) AS DistinctCount
            FROM [@schema].[@table]
        `);

        const stats = statsResult.recordset[0];

        // Get top values
        const topValuesResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .input('column', columnName)
            .input('topN', topN)
            .query<{ Value: string | number; Count: number }>(`
            SELECT TOP (@topN)
                [@column] AS Value,
                COUNT(*) AS Count
            FROM [@schema].[@table]
            WHERE [@column] IS NOT NULL
            GROUP BY [@column]
            ORDER BY COUNT(*) DESC
        `);

        const topValues: ValueCount[] = topValuesResult.recordset.map((row) => ({
            value: String(row.Value),
            count: row.Count,
        }));

        // Get numeric stats for numeric columns
        let numericStats: NumericStats | null = null;
        if (
            dataType.includes('int') ||
            dataType.includes('decimal') ||
            dataType.includes('numeric') ||
            dataType.includes('float') ||
            dataType.includes('real') ||
            dataType.includes('money') ||
            dataType.includes('smallmoney') ||
            dataType.includes('bigint')
        ) {
            const numResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .input('column', columnName)
                .query<{
                    Min: number;
                    Max: number;
                    Avg: number;
                    Median: number | null;
                    StdDev: number | null;
                }>(`
                SELECT
                    MIN([@column]) AS Min,
                    MAX([@column]) AS Max,
                    AVG([@column]) AS Avg,
                    NULL,
                    NULL
                FROM [@schema].[@table]
                WHERE [@column] IS NOT NULL
            `);

            // Calculate median using percentile
            const medianResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .input('column', columnName)
                .query<{ Median: number }>(`
                SELECT
                    PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY [@column]) OVER () AS Median
                FROM [@schema].[@table]
                WHERE [@column] IS NOT NULL
            `);

            // Calculate standard deviation
            const stdDevResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .input('column', columnName)
                .query<{ StdDev: number }>(`
                SELECT
                    STDEV([@column]) AS StdDev
                FROM [@schema].[@table]
                WHERE [@column] IS NOT NULL
            `);

            numericStats = {
                min: numResult.recordset[0].Min,
                max: numResult.recordset[0].Max,
                avg: numResult.recordset[0].Avg,
                median: medianResult.recordset[0]?.Median || 0,
                stdDev: stdDevResult.recordset[0]?.StdDev || 0,
            };
        }

        // Get string stats for string columns
        let stringStats: StringStats | null = null;
        if (
            dataType.includes('char') ||
            dataType.includes('varchar') ||
            dataType.includes('text') ||
            dataType.includes('nchar') ||
            dataType.includes('nvarchar') ||
            dataType.includes('ntext')
        ) {
            const strResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .input('column', columnName)
                .query<{
                    AvgLength: number;
                    MaxLength: number;
                    MinLength: number;
                }>(`
                SELECT
                    AVG(LEN([@column])) AS AvgLength,
                    MAX(LEN([@column])) AS MaxLength,
                    MIN(LEN([@column])) AS MinLength
                FROM [@schema].[@table]
                WHERE [@column] IS NOT NULL
            `);

            // Pattern matching
            const patterns: PatternMatch[] = [];

            // Email pattern
            const emailPatternResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .input('column', columnName)
                .query<{ Count: number }>(`
                SELECT COUNT(*) AS Count
                FROM [@schema].[@table]
                WHERE [@column] LIKE '%_@_%._%'
                    AND [@column] NOT LIKE '%@%@%'
                    AND LEN([@column]) > 5
            `);
            if (emailPatternResult.recordset[0].Count > 0) {
                patterns.push({
                    pattern: 'EMAIL',
                    count: emailPatternResult.recordset[0].Count,
                    percentage: (emailPatternResult.recordset[0].Count / stats.DistinctCount) * 100,
                });
            }

            // Phone pattern (simple)
            const phonePatternResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .input('column', columnName)
                .query<{ Count: number }>(`
                SELECT COUNT(*) AS Count
                FROM [@schema].[@table]
                WHERE [@column] LIKE '[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]'
                    OR [@column] LIKE '([0-9][0-9][0-9]) [0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]'
            `);
            if (phonePatternResult.recordset[0].Count > 0) {
                patterns.push({
                    pattern: 'PHONE',
                    count: phonePatternResult.recordset[0].Count,
                    percentage: (phonePatternResult.recordset[0].Count / stats.DistinctCount) * 100,
                });
            }

            // UUID pattern
            const uuidPatternResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .input('column', columnName)
                .query<{ Count: number }>(`
                SELECT COUNT(*) AS Count
                FROM [@schema].[@table]
                WHERE [@column] LIKE '[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]-%'
                    OR [@column] LIKE '[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]-%'
            `);
            if (uuidPatternResult.recordset[0].Count > 0) {
                patterns.push({
                    pattern: 'UUID',
                    count: uuidPatternResult.recordset[0].Count,
                    percentage: (uuidPatternResult.recordset[0].Count / stats.DistinctCount) * 100,
                });
            }

            stringStats = {
                avgLength: strResult.recordset[0].AvgLength,
                maxLength: strResult.recordset[0].MaxLength,
                minLength: strResult.recordset[0].MinLength,
                patternMatches: patterns,
            };
        }

        const data: ColumnDistribution = {
            schema: schemaName,
            tableName: tableName,
            columnName: columnName,
            dataType: dataType,
            totalRows: stats.TotalRows,
            nullCount: stats.NullCount,
            nullPercentage: stats.NullPercentage,
            distinctCount: stats.DistinctCount,
            topValues: topValues,
            numericStats: numericStats,
            stringStats: stringStats,
        };

        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}