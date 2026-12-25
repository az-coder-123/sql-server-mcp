import { getPool } from '../config/database';
import {
    ColumnDistribution,
    ComprehensiveDataProfile,
    DetailedColumnProfile,
    PatternAnalysis,
    TableOverview,
    ToolResult,
} from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier } from '../utils/sqlQuote';
import { toolError } from '../utils/toolResult';
import { comparableExpression, getColumnDistribution, quoteTableName } from './columnTools';
import { computeQualityMetrics } from './dataQualityMetrics';

type Pool = Awaited<ReturnType<typeof getPool>>;

/** Values beyond this many standard deviations from the mean are outliers. */
const OUTLIER_STD_DEVS = 2;

/** Classifies a string value expression into a coarse pattern name. */
function patternCase(value: string): string {
    return `CASE
            WHEN ${value} LIKE '[0-9][0-9][0-9][0-9]-%' THEN 'Date: YYYY-MM-DD'
            WHEN ${value} LIKE '[0-9][0-9][0-9][0-9]' THEN '4-digit number'
            WHEN ${value} LIKE '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-%' THEN 'UUID/GUID'
            WHEN ${value} LIKE '%@%.%' THEN 'Email'
            WHEN ${value} LIKE '%[0-9]%' AND LEN(${value}) BETWEEN 10 AND 15 THEN 'Phone number'
            WHEN ${value} LIKE '[A-Za-z][A-Za-z][A-Za-z]%' THEN 'Name-like'
            ELSE 'Other'
        END`;
}

async function findOutliers(pool: Pool, table: string, col: string, stats: { avg: number; stdDev: number }): Promise<string[]> {
    const result = await pool
        .request()
        .input('lowerBound', stats.avg - stats.stdDev * OUTLIER_STD_DEVS)
        .input('upperBound', stats.avg + stats.stdDev * OUTLIER_STD_DEVS)
        .input('limit', 10)
        .query<{ OutlierValue: string }>(`
        SELECT TOP (@limit) CAST(${col} AS NVARCHAR(100)) AS OutlierValue
        FROM ${table}
        WHERE ${col} < @lowerBound OR ${col} > @upperBound
        ORDER BY ${col}`);
    return result.recordset.map((r) => r.OutlierValue);
}

async function analyzePatterns(pool: Pool, table: string, value: string): Promise<PatternAnalysis> {
    const result = await pool.request().input('limit', 10).query<{ Pattern: string; Count: number }>(`
        SELECT TOP (@limit) ${patternCase(value)} AS Pattern, COUNT(*) AS Count
        FROM ${table}
        WHERE ${value} IS NOT NULL
        GROUP BY ${patternCase(value)}
        ORDER BY Count DESC`);
    return {
        commonPatterns: result.recordset.map((r) => r.Pattern),
        patternCounts: Object.fromEntries(result.recordset.map((r) => [r.Pattern, r.Count])),
    };
}

/** Distribution plus outliers (numeric, beyond 2 standard deviations) and value patterns (strings). */
async function profileColumn(
    pool: Pool,
    schemaName: string,
    tableName: string,
    table: string,
    columnName: string
): Promise<DetailedColumnProfile | null> {
    const result = await getColumnDistribution(tableName, columnName, schemaName, 20, false);
    if (!result.success || !result.data) {
        return null;
    }
    const distribution = result.data as ColumnDistribution;
    const col = quoteIdentifier(columnName);
    const outliers = distribution.numericStats ? await findOutliers(pool, table, col, distribution.numericStats) : [];
    const patternAnalysis = distribution.stringStats
        ? await analyzePatterns(pool, table, comparableExpression(col, distribution.dataType))
        : { commonPatterns: [], patternCounts: {} };
    return { ...distribution, outliers, patternAnalysis };
}

const VERIFY_SQL = `
    SELECT 1 AS [Exists]
    FROM sys.tables t
    INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
    WHERE s.name = @schema AND t.name = @table`;

/** Rows from the heap or clustered index only; size from every allocation unit. */
const OVERVIEW_SQL = `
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
    WHERE sc.name = @schema AND t.name = @table`;

const COLUMNS_SQL = `
    SELECT c.name AS ColumnName
    FROM sys.columns c
    INNER JOIN sys.tables t ON c.object_id = t.object_id
    INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
    WHERE s.name = @schema AND t.name = @table
    ORDER BY c.column_id`;

/**
 * Get comprehensive data profile for a table
 * @param tableName Name of the table
 * @param schema Schema name (default: dbo)
 * @param _sampleSize Accepted for compatibility; every row is profiled
 */
export async function getDataProfile(tableName: string, schema?: string, _sampleSize: number = 10000): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();
        const run = <T>(sql: string) => pool.request().input('schema', schemaName).input('table', tableName).query<T>(sql);

        if ((await run<{ Exists: number }>(VERIFY_SQL)).recordset.length === 0) {
            return toolError('TABLE_NOT_FOUND', `Table "${schemaName}.${tableName}" not found.`, 'Use the "list_tables" tool to see available tables.');
        }
        const stats = (await run<{ RowCount: number; DataSizeMB: number; CreatedAt: Date; LastModified: Date }>(OVERVIEW_SQL)).recordset[0];
        const columns = (await run<{ ColumnName: string }>(COLUMNS_SQL)).recordset;
        const overview: TableOverview = {
            rowCount: Number(stats?.RowCount ?? 0),
            dataSizeMB: stats?.DataSizeMB ?? 0,
            columnCount: columns.length,
            createdAt: stats?.CreatedAt ?? null,
            lastModified: stats?.LastModified ?? null,
        };

        const table = quoteTableName(schemaName, tableName);
        const columnProfiles: DetailedColumnProfile[] = [];
        for (const { ColumnName } of columns) {
            const profile = await profileColumn(pool, schemaName, tableName, table, ColumnName);
            if (profile) columnProfiles.push(profile);
        }
        const profile: ComprehensiveDataProfile = {
            schema: schemaName,
            tableName,
            overview,
            columnProfiles,
            dataQualityMetrics: computeQualityMetrics(columnProfiles),
        };
        return { success: true, data: profile };
    } catch (err) {
        return mapSqlError(err);
    }
}
