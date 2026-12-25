import { getPool } from '../config/database';
import {
    ColumnDistribution,
    ComprehensiveDataProfile,
    DataQualityMetrics,
    DetailedColumnProfile,
    PatternAnalysis,
    TableOverview,
    ToolResult,
    ToolSuccess,
} from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { getColumnDistribution } from './columnTools';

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

        // Get table overview
        const overviewResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{ RowCount: number; DataSizeMB: number; CreatedAt: Date; LastModified: Date }>(`
            SELECT
                SUM(p.rows) AS [RowCount],
                CAST(SUM(a.total_pages) * 8.0 / 1024.0 AS DECIMAL(10,2)) AS DataSizeMB,
                MIN(STATS_DATE(s.create_date)) AS CreatedAt,
                MAX(STATS_DATE(s.modify_date)) AS LastModified
            FROM sys.tables t
            INNER JOIN sys.indexes i ON t.object_id = i.object_id
            INNER JOIN sys.partitions p ON i.object_id = p.object_id AND i.index_id = p.index_id
            INNER JOIN sys.allocation_units a ON p.partition_id = a.container_id
            INNER JOIN sys.filegroups f ON a.data_space_id = f.data_space_id
            INNER JOIN sys.database_principals s ON t.principal_id = s.principal_id
            INNER JOIN sys.schemas sc ON t.schema_id = sc.schema_id
            WHERE sc.name = @schema AND t.name = @table
            GROUP BY t.object_id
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
            rowCount: overviewResult.recordset[0].RowCount,
            dataSizeMB: overviewResult.recordset[0].DataSizeMB,
            columnCount: columnCountResult.recordset[0].ColumnCount,
            createdAt: overviewResult.recordset[0].CreatedAt,
            lastModified: overviewResult.recordset[0].LastModified,
        };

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

                // Get outliers for numeric columns
                let outliers: string[] = [];
                if (distribution.numericStats) {
                    const stats = distribution.numericStats;
                    const stdDevMultiplier = 2; // 2 standard deviations

                    const outlierResult = await pool
                        .request()
                        .input('schema', schemaName)
                        .input('table', tableName)
                        .input('column', columnRow.ColumnName)
                        .input('lowerBound', stats.avg - stats.stdDev * stdDevMultiplier)
                        .input('upperBound', stats.avg + stats.stdDev * stdDevMultiplier)
                        .input('limit', 10)
                        .query<{ OutlierValue: string }>(`
                        SELECT TOP (@limit) CAST([@column] AS VARCHAR(MAX)) AS OutlierValue
                        FROM [@schema].[@table]
                        WHERE [@column] < @lowerBound OR [@column] > @upperBound
                        ORDER BY [@column]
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
                        .input('schema', schemaName)
                        .input('table', tableName)
                        .input('column', columnRow.ColumnName)
                        .input('limit', 10)
                        .query<{ Pattern: string; Count: number }>(`
                        SELECT TOP (@limit)
                            CASE
                                WHEN [@column] LIKE '[0-9][0-9][0-9][0-9]-%' THEN 'Date: YYYY-MM-DD'
                                WHEN [@column] LIKE '[0-9][0-9][0-9][0-9]' THEN '4-digit number'
                                WHEN [@column] LIKE '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-%' THEN 'UUID/GUID'
                                WHEN [@column] LIKE '%@%.%' THEN 'Email'
                                WHEN [@column] LIKE '%[0-9]%' AND LEN([@column]) BETWEEN 10 AND 15 THEN 'Phone number'
                                WHEN [@column] LIKE '[A-Za-z][A-Za-z][A-Za-z]%' THEN 'Name-like'
                                ELSE 'Other'
                            END AS Pattern,
                            COUNT(*) AS Count
                        FROM [@schema].[@table]
                        WHERE [@column] IS NOT NULL
                        GROUP BY
                            CASE
                                WHEN [@column] LIKE '[0-9][0-9][0-9][0-9]-%' THEN 'Date: YYYY-MM-DD'
                                WHEN [@column] LIKE '[0-9][0-9][0-9][0-9]' THEN '4-digit number'
                                WHEN [@column] LIKE '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-%' THEN 'UUID/GUID'
                                WHEN [@column] LIKE '%@%.%' THEN 'Email'
                                WHEN [@column] LIKE '%[0-9]%' AND LEN([@column]) BETWEEN 10 AND 15 THEN 'Phone number'
                                WHEN [@column] LIKE '[A-Za-z][A-Za-z][A-Za-z]%' THEN 'Name-like'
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

                columnProfiles.push({
                    ...distribution,
                    outliers,
                    patternAnalysis,
                });
            }
        }

        // Calculate data quality metrics
        const qualityMetrics: DataQualityMetrics = {
            overallScore: 0,
            completenessScore: 0,
            consistencyScore: 0,
            validityScore: 0,
            issues: [],
        };

        // Completeness: percentage of non-null values across all columns
        let totalValues = 0;
        let nullValues = 0;
        for (const profile of columnProfiles) {
            totalValues += profile.totalRows;
            nullValues += profile.nullCount;
        }
        qualityMetrics.completenessScore =
            totalValues > 0 ? ((totalValues - nullValues) / totalValues) * 100 : 100;

        // Consistency: check for duplicate values and uniformity
        let consistencyScoreSum = 0;
        let consistencyColumns = 0;
        for (const profile of columnProfiles) {
            // High cardinality indicates good consistency for identifiers
            // Low cardinality with many duplicates indicates potential issues
            const uniqueRatio = profile.distinctCount / profile.totalRows;
            if (uniqueRatio > 0.9) {
                consistencyScoreSum += 100;
            } else if (uniqueRatio > 0.5) {
                consistencyScoreSum += 80;
            } else {
                consistencyScoreSum += 60;
            }
            consistencyColumns++;
        }
        qualityMetrics.consistencyScore =
            consistencyColumns > 0 ? consistencyScoreSum / consistencyColumns : 100;

        // Validity: check for data type consistency and pattern violations
        let validityScoreSum = 0;
        let validityColumns = 0;
        for (const profile of columnProfiles) {
            if (profile.stringStats && profile.stringStats.patternMatches.length > 0) {
                // String columns with recognized patterns are generally valid
                validityScoreSum += 90;
            } else if (profile.numericStats) {
                // Numeric columns with reasonable distribution
                const stats = profile.numericStats;
                if (stats.min >= 0 && stats.stdDev / stats.avg < 2) {
                    validityScoreSum += 100;
                } else {
                    validityScoreSum += 80;
                }
            } else {
                validityScoreSum += 85;
            }
            validityColumns++;
        }
        qualityMetrics.validityScore =
            validityColumns > 0 ? validityScoreSum / validityColumns : 100;

        // Overall score (weighted average)
        qualityMetrics.overallScore =
            qualityMetrics.completenessScore * 0.4 +
            qualityMetrics.consistencyScore * 0.3 +
            qualityMetrics.validityScore * 0.3;

        // Generate issues based on scores
        if (qualityMetrics.completenessScore < 90) {
            qualityMetrics.issues.push(
                `Low data completeness (${qualityMetrics.completenessScore.toFixed(1)}%). Consider handling missing values.`
            );
        }
        if (qualityMetrics.consistencyScore < 80) {
            qualityMetrics.issues.push(
                `Low data consistency (${qualityMetrics.consistencyScore.toFixed(1)}%). Review duplicate values and data standardization.`
            );
        }
        if (qualityMetrics.validityScore < 85) {
            qualityMetrics.issues.push(
                `Data validity concerns (${qualityMetrics.validityScore.toFixed(1)}%). Review data type constraints and patterns.`
            );
        }
        if (qualityMetrics.issues.length === 0) {
            qualityMetrics.issues.push('No significant data quality issues detected.');
        }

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