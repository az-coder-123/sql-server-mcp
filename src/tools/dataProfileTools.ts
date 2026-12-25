import { getPool } from '../config/database';
import {
    ColumnDistribution,
    ComprehensiveDataProfile,
    DetailedColumnProfile,
    PatternAnalysis,
    TableOverview,
    ToolResult,
    ToolSuccess,
} from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { computeQualityMetrics } from './dataQualityMetrics';
import { comparableExpression, getColumnDistribution, quoteTableName } from './columnTools';
import { quoteIdentifier } from '../utils/sqlQuote';

type Pool = Awaited<ReturnType<typeof getPool>>;

/** Distribution plus outliers (numeric, beyond 2 standard deviations) and value patterns (strings). */
async function profileColumn(
    pool: Pool,
    schemaName: string,
    tableName: string,
    table: string,
    columnRow: { ColumnName: string }
): Promise<DetailedColumnProfile | null> {
    // Get distribution data for each column
    const distResult = (await getColumnDistribution(
        tableName,
        columnRow.ColumnName,
        schemaName,
        20,
        false
    )) as ToolSuccess;

    if (distResult && distResult.data) {
        const distribution = distResult.data as ColumnDistribution;
        const col = quoteIdentifier(columnRow.ColumnName);
        const value = comparableExpression(col, distribution.dataType);

        // Get outliers for numeric columns
        let outliers: string[] = [];
        if (distribution.numericStats) {
            const stats = distribution.numericStats;
            const stdDevMultiplier = 2; // 2 standard deviations

            const outlierResult = await pool
                .request()
                .input('lowerBound', stats.avg - stats.stdDev * stdDevMultiplier)
                .input('upperBound', stats.avg + stats.stdDev * stdDevMultiplier)
                .input('limit', 10)
                .query<{ OutlierValue: string }>(`
                SELECT TOP (@limit) CAST(${col} AS NVARCHAR(100)) AS OutlierValue
                FROM ${table}
                WHERE ${col} < @lowerBound OR ${col} > @upperBound
                ORDER BY ${col}
            `);

            outliers = outlierResult.recordset.map((r) => r.OutlierValue);
        }

        // Get pattern analysis for string columns
        let patternAnalysis: PatternAnalysis = {
            commonPatterns: [],
            patternCounts: {},
        };
        if (distribution.stringStats) {
            // Get common patterns
            const patternResult = await pool
                .request()
                .input('limit', 10)
                .query<{ Pattern: string; Count: number }>(`
                SELECT TOP (@limit)
                    CASE
                        WHEN ${value} LIKE '[0-9][0-9][0-9][0-9]-%' THEN 'Date: YYYY-MM-DD'
                        WHEN ${value} LIKE '[0-9][0-9][0-9][0-9]' THEN '4-digit number'
                        WHEN ${value} LIKE '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-%' THEN 'UUID/GUID'
                        WHEN ${value} LIKE '%@%.%' THEN 'Email'
                        WHEN ${value} LIKE '%[0-9]%' AND LEN(${value}) BETWEEN 10 AND 15 THEN 'Phone number'
                        WHEN ${value} LIKE '[A-Za-z][A-Za-z][A-Za-z]%' THEN 'Name-like'
                        ELSE 'Other'
                    END AS Pattern,
                    COUNT(*) AS Count
                FROM ${table}
                WHERE ${value} IS NOT NULL
                GROUP BY
                    CASE
                        WHEN ${value} LIKE '[0-9][0-9][0-9][0-9]-%' THEN 'Date: YYYY-MM-DD'
                        WHEN ${value} LIKE '[0-9][0-9][0-9][0-9]' THEN '4-digit number'
                        WHEN ${value} LIKE '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-%' THEN 'UUID/GUID'
                        WHEN ${value} LIKE '%@%.%' THEN 'Email'
                        WHEN ${value} LIKE '%[0-9]%' AND LEN(${value}) BETWEEN 10 AND 15 THEN 'Phone number'
                        WHEN ${value} LIKE '[A-Za-z][A-Za-z][A-Za-z]%' THEN 'Name-like'
                        ELSE 'Other'
                    END
                ORDER BY Count DESC
            `);

            const commonPatterns = patternResult.recordset.map((r) => r.Pattern);
            const patternCounts: Record<string, number> = {};
            for (const row of patternResult.recordset) {
                patternCounts[row.Pattern] = row.Count;
            }
            patternAnalysis = {
                commonPatterns,
                patternCounts,
            };
        }

        return { ...distribution, outliers, patternAnalysis };
    }
    return null;
}

/**
 * Get comprehensive data profile for a table
 * @param tableName Name of the table
 * @param schema Schema name (default: dbo)
 * @param sampleSize Number of rows to sample for detailed analysis (default: 10000)
 */
export async function getDataProfile(
    tableName: string,
    schema?: string,
    sampleSize: number = 10000
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        // Verify table exists
        const verifyResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{ Exists: number }>(`
            SELECT 1 AS [Exists]
            FROM sys.tables t
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema AND t.name = @table
        `);

        if (verifyResult.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'TABLE_NOT_FOUND',
                    message: `Table "${schemaName}.${tableName}" not found.`,
                    suggestion: 'Use the "list_tables" tool to see available tables.',
                },
            };
        }

        // Get table overview: rows from the heap or clustered index only, size from every allocation unit
        const overviewResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{ RowCount: number; DataSizeMB: number; CreatedAt: Date; LastModified: Date }>(`
            SELECT
                (SELECT SUM(p.rows) FROM sys.partitions p
                 WHERE p.object_id = t.object_id AND p.index_id IN (0, 1)) AS [RowCount],
                (SELECT CAST(SUM(a.total_pages) * 8.0 / 1024.0 AS DECIMAL(18,2))
                 FROM sys.partitions p
                 INNER JOIN sys.allocation_units a ON a.container_id = p.partition_id
                 WHERE p.object_id = t.object_id) AS DataSizeMB,
                t.create_date AS CreatedAt,
                t.modify_date AS LastModified
            FROM sys.tables t
            INNER JOIN sys.schemas sc ON t.schema_id = sc.schema_id
            WHERE sc.name = @schema AND t.name = @table
        `);

        // Get column count
        const columnCountResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{ ColumnCount: number }>(`
            SELECT COUNT(*) AS ColumnCount
            FROM sys.columns c
            INNER JOIN sys.tables t ON c.object_id = t.object_id
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema AND t.name = @table
        `);

        const overview: TableOverview = {
            rowCount: Number(overviewResult.recordset[0]?.RowCount ?? 0),
            dataSizeMB: overviewResult.recordset[0]?.DataSizeMB ?? 0,
            columnCount: columnCountResult.recordset[0]?.ColumnCount ?? 0,
            createdAt: overviewResult.recordset[0]?.CreatedAt ?? null,
            lastModified: overviewResult.recordset[0]?.LastModified ?? null,
        };

        const table = quoteTableName(schemaName, tableName);

        // Get all columns
        const columnsResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{ ColumnName: string }>(`
            SELECT c.name AS ColumnName
            FROM sys.columns c
            INNER JOIN sys.tables t ON c.object_id = t.object_id
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema AND t.name = @table
            ORDER BY c.column_id
        `);

        // Get detailed column profiles
        const columnProfiles: DetailedColumnProfile[] = [];

        for (const columnRow of columnsResult.recordset) {
            const columnProfile = await profileColumn(pool, schemaName, tableName, table, columnRow);
            if (columnProfile) {
                columnProfiles.push(columnProfile);
            }
        }

        const qualityMetrics = computeQualityMetrics(columnProfiles);

        const profile: ComprehensiveDataProfile = {
            schema: schemaName,
            tableName: tableName,
            overview,
            columnProfiles,
            dataQualityMetrics: qualityMetrics,
        };

        return { success: true, data: profile };
    } catch (err) {
        return mapSqlError(err);
    }
}