import { getPool } from '../config/database';
import { ColumnDistribution, NumericStats, PatternMatch, StringStats, ToolResult, ValueCount } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier, toSqlInt } from '../utils/sqlQuote';

type Pool = Awaited<ReturnType<typeof getPool>>;

const NUMERIC_TYPES = new Set(['tinyint', 'smallint', 'int', 'bigint', 'decimal', 'numeric', 'float', 'real', 'money', 'smallmoney']);
const STRING_TYPES = new Set(['char', 'varchar', 'nchar', 'nvarchar', 'text', 'ntext']);

/**
 * Expression usable in COUNT(DISTINCT), GROUP BY and LEN for a quoted column.
 * Legacy LOB, xml and spatial types cannot be compared directly, so they are converted.
 */
export function comparableExpression(column: string, dataType: string): string {
    switch (dataType.toLowerCase()) {
        case 'text':
            return `CAST(${column} AS VARCHAR(MAX))`;
        case 'ntext':
        case 'xml':
            return `CAST(${column} AS NVARCHAR(MAX))`;
        case 'image':
            return `CAST(${column} AS VARBINARY(MAX))`;
        case 'geography':
        case 'geometry':
            return `${column}.STAsText()`;
        case 'hierarchyid':
            return `${column}.ToString()`;
        default:
            return column;
    }
}

/** Quoted two-part name: [schema].[table]. */
export function quoteTableName(schema: string, table: string): string {
    return `${quoteIdentifier(schema)}.${quoteIdentifier(table)}`;
}

async function readNumericStats(pool: Pool, table: string, col: string): Promise<NumericStats> {
    const result = await pool.request().query<{ Min: number; Max: number; Avg: number; StdDev: number | null; Median: number | null }>(`
        SELECT
            MIN(${col}) AS [Min],
            MAX(${col}) AS [Max],
            AVG(CAST(${col} AS FLOAT)) AS [Avg],
            STDEV(${col}) AS StdDev,
            (SELECT TOP 1 PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ${col}) OVER ()
             FROM ${table} WHERE ${col} IS NOT NULL) AS Median
        FROM ${table}
        WHERE ${col} IS NOT NULL
    `);
    const row = result.recordset[0];
    return {
        min: row?.Min ?? 0,
        max: row?.Max ?? 0,
        avg: row?.Avg ?? 0,
        median: row?.Median ?? 0,
        stdDev: row?.StdDev ?? 0,
    };
}

async function readStringStats(pool: Pool, table: string, value: string, distinctCount: number): Promise<StringStats> {
    const result = await pool.request().query<{
        AvgLength: number;
        MaxLength: number;
        MinLength: number;
        EmailCount: number;
        PhoneCount: number;
        UuidCount: number;
    }>(`
        SELECT
            AVG(CAST(LEN(${value}) AS FLOAT)) AS AvgLength,
            MAX(LEN(${value})) AS MaxLength,
            MIN(LEN(${value})) AS MinLength,
            SUM(CASE WHEN ${value} LIKE '%_@_%._%' AND ${value} NOT LIKE '%@%@%' THEN 1 ELSE 0 END) AS EmailCount,
            SUM(CASE WHEN ${value} LIKE '[0-9][0-9][0-9]-[0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]'
                       OR ${value} LIKE '([0-9][0-9][0-9]) [0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]' THEN 1 ELSE 0 END) AS PhoneCount,
            SUM(CASE WHEN ${value} LIKE '[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]-[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]-%'
                     THEN 1 ELSE 0 END) AS UuidCount
        FROM ${table}
        WHERE ${value} IS NOT NULL
    `);
    const row = result.recordset[0];
    const patternMatches: PatternMatch[] = [];
    for (const [pattern, count] of [
        ['EMAIL', row?.EmailCount],
        ['PHONE', row?.PhoneCount],
        ['UUID', row?.UuidCount],
    ] as const) {
        if (count && count > 0) {
            patternMatches.push({ pattern, count, percentage: distinctCount > 0 ? (count / distinctCount) * 100 : 0 });
        }
    }
    return {
        avgLength: row?.AvgLength ?? 0,
        maxLength: row?.MaxLength ?? 0,
        minLength: row?.MinLength ?? 0,
        patternMatches,
    };
}

async function findColumnType(pool: Pool, schema: string, table: string, column: string): Promise<string | undefined> {
    const result = await pool
        .request()
        .input('schema', schema)
        .input('table', table)
        .input('column', column)
        .query<{ DataType: string }>(`
            SELECT CASE WHEN ty.is_user_defined = 1 AND ty.is_assembly_type = 0
                        THEN TYPE_NAME(ty.system_type_id) ELSE ty.name END AS DataType
            FROM sys.columns c
            INNER JOIN sys.types ty ON c.user_type_id = ty.user_type_id
            INNER JOIN sys.tables t ON c.object_id = t.object_id
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema AND t.name = @table AND c.name = @column
        `);
    return result.recordset[0]?.DataType;
}

/**
 * Get detailed distribution statistics for a specific column.
 * Identifiers are verified against the catalog first, then inlined with quoteIdentifier:
 * T-SQL cannot bind a table or column name as a parameter.
 * @param includeHistogram Accepted for compatibility; histograms are not computed.
 */
export async function getColumnDistribution(
    tableName: string,
    columnName: string,
    schema?: string,
    topN: number = 20,
    _includeHistogram: boolean = false
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        const dataType = await findColumnType(pool, schemaName, tableName, columnName);
        if (!dataType) {
            return {
                success: false,
                error: {
                    errorCode: 'COLUMN_NOT_FOUND',
                    message: `Column "${schemaName}.${tableName}.${columnName}" not found.`,
                    suggestion: 'Use the "describe_table" tool to see available columns.',
                },
            };
        }

        const table = quoteTableName(schemaName, tableName);
        const col = quoteIdentifier(columnName);
        const value = comparableExpression(col, dataType);

        const statsResult = await pool.request().query<{ TotalRows: number; NullCount: number; DistinctCount: number }>(`
            SELECT
                COUNT_BIG(*) AS TotalRows,
                SUM(CASE WHEN ${col} IS NULL THEN 1 ELSE 0 END) AS NullCount,
                COUNT(DISTINCT ${value}) AS DistinctCount
            FROM ${table}
        `);
        const totalRows = Number(statsResult.recordset[0]?.TotalRows ?? 0);
        const nullCount = statsResult.recordset[0]?.NullCount ?? 0;
        const distinctCount = statsResult.recordset[0]?.DistinctCount ?? 0;

        const topValuesResult = await pool
            .request()
            .input('topN', toSqlInt(topN, 20, 1, 1000))
            .query<{ Value: string | number; Count: number }>(`
                SELECT TOP (@topN) ${value} AS Value, COUNT(*) AS [Count]
                FROM ${table}
                WHERE ${col} IS NOT NULL
                GROUP BY ${value}
                ORDER BY COUNT(*) DESC
            `);
        const topValues: ValueCount[] = topValuesResult.recordset.map((row) => ({
            value: String(row.Value),
            count: row.Count,
        }));

        const type = dataType.toLowerCase();
        const data: ColumnDistribution = {
            schema: schemaName,
            tableName,
            columnName,
            dataType,
            totalRows,
            nullCount,
            nullPercentage: totalRows > 0 ? (nullCount / totalRows) * 100 : 0,
            distinctCount,
            topValues,
            numericStats: NUMERIC_TYPES.has(type) ? await readNumericStats(pool, table, col) : null,
            stringStats: STRING_TYPES.has(type) ? await readStringStats(pool, table, value, distinctCount) : null,
        };

        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}
