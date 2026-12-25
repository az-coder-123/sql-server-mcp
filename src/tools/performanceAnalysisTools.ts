import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteNString, toSqlInt } from '../utils/sqlQuote';

/**
 * Suggest index optimizations based on missing index DMVs and usage stats
 */
export async function suggestIndexOptimizations(
    schema: string = 'dbo',
    topN: number = 10
): Promise<ToolResult> {
    try {
        const top = toSqlInt(topN, 10, 1, 1000);
        const pool = await getPool();

        // Missing indexes
        const missingIndexes = await pool.request().query(`
            SELECT TOP (${top})
                OBJECT_NAME(mid.object_id) AS tableName,
                mid.equality_columns AS equalityColumns,
                mid.inequality_columns AS inequalityColumns,
                mid.included_columns AS includedColumns,
                migs.user_seeks AS userSeeks,
                migs.user_scans AS userScans,
                migs.avg_user_impact AS avgUserImpact,
                migs.avg_user_impact * (migs.user_seeks + migs.user_scans) AS improvementScore
            FROM sys.dm_db_missing_index_details mid
            INNER JOIN sys.dm_db_missing_index_groups mig ON mid.index_handle = mig.index_handle
            INNER JOIN sys.dm_db_missing_index_group_stats migs ON mig.index_group_handle = migs.group_handle
            WHERE OBJECT_SCHEMA_NAME(mid.object_id) = ${quoteNString(schema)}
            ORDER BY improvementScore DESC
        `);

        // Unused indexes
        const unusedIndexes = await pool.request().query(`
            SELECT TOP (${top})
                OBJECT_NAME(i.object_id) AS tableName,
                i.name AS indexName,
                i.type_desc AS indexType,
                us.user_seeks AS userSeeks,
                us.user_scans AS userScans,
                us.user_lookups AS userLookups,
                us.user_updates AS userUpdates,
                CASE 
                    WHEN us.user_seeks + us.user_scans + us.user_lookups = 0 THEN 'Never Used'
                    ELSE 'Rarely Used'
                END AS usageStatus
            FROM sys.indexes i
            INNER JOIN sys.dm_db_index_usage_stats us ON i.object_id = us.object_id AND i.index_id = us.index_id
            WHERE i.type_desc IN ('NONCLUSTERED', 'CLUSTERED')
                AND OBJECT_SCHEMA_NAME(i.object_id) = ${quoteNString(schema)}
                AND i.is_primary_key = 0
                AND us.database_id = DB_ID()
                AND (us.user_seeks + us.user_scans + us.user_lookups = 0 
                     OR us.user_updates > (us.user_seeks + us.user_scans + us.user_lookups) * 10)
            ORDER BY us.user_updates DESC
        `);

        // Index fragmentation
        const fragmentedIndexes = await pool.request().query(`
            SELECT TOP (${top})
                OBJECT_NAME(ips.object_id) AS tableName,
                i.name AS indexName,
                ips.avg_fragmentation_in_percent AS fragmentationPercent,
                ips.page_count AS pageCount,
                CASE 
                    WHEN ips.avg_fragmentation_in_percent > 30 THEN 'REBUILD'
                    WHEN ips.avg_fragmentation_in_percent > 5 THEN 'REORGANIZE'
                    ELSE 'OK'
                END AS recommendation
            FROM sys.dm_db_index_physical_stats(DB_ID(), NULL, NULL, NULL, 'LIMITED') ips
            INNER JOIN sys.indexes i ON ips.object_id = i.object_id AND ips.index_id = i.index_id
            WHERE ips.avg_fragmentation_in_percent > 5
                AND ips.page_count > 1000
                AND OBJECT_SCHEMA_NAME(ips.object_id) = ${quoteNString(schema)}
            ORDER BY ips.avg_fragmentation_in_percent DESC
        `);

        return {
            success: true,
            data: {
                schema,
                missingIndexes: {
                    description: 'Indexes that SQL Server suggests creating',
                    recommendations: missingIndexes.recordset,
                },
                unusedIndexes: {
                    description: 'Indexes that are rarely or never used (candidates for removal)',
                    recommendations: unusedIndexes.recordset,
                },
                fragmentedIndexes: {
                    description: 'Indexes that need maintenance',
                    recommendations: fragmentedIndexes.recordset,
                },
            },
        };
    } catch (err) {
        return mapSqlError(err, 'Suggest index optimizations');
    }
}

/**
 * Analyze query performance using execution statistics DMVs
 */
export async function analyzeQueryPerformance(
    schema: string = 'dbo',
    topN: number = 10
): Promise<ToolResult> {
    try {
        const top = toSqlInt(topN, 10, 1, 1000);
        const pool = await getPool();

        // Top slow stored procedures
        const slowProcedures = await pool.request().query(`
            SELECT TOP (${top})
                OBJECT_NAME(ps.object_id) AS procedureName,
                ps.execution_count AS executionCount,
                CAST(ps.total_elapsed_time / 1000000.0 AS DECIMAL(18,2)) AS totalElapsedSeconds,
                CAST(ps.total_elapsed_time / ps.execution_count / 1000000.0 AS DECIMAL(18,4)) AS avgElapsedSeconds,
                CAST(ps.total_worker_time / 1000000.0 AS DECIMAL(18,2)) AS totalCpuSeconds,
                CAST(ps.total_logical_reads AS BIGINT) AS totalLogicalReads,
                CAST(ps.total_logical_reads / ps.execution_count AS BIGINT) AS avgLogicalReads,
                ps.cached_time AS cachedTime
            FROM sys.dm_exec_procedure_stats ps
            WHERE ps.database_id = DB_ID()
                AND OBJECT_SCHEMA_NAME(ps.object_id) = ${quoteNString(schema)}
                AND ps.execution_count > 0
            ORDER BY ps.total_elapsed_time DESC
        `);

        // Top resource-consuming queries
        const topQueries = await pool.request().query(`
            SELECT TOP (${top})
                SUBSTRING(st.text, (qs.statement_start_offset / 2) + 1,
                    ((CASE qs.statement_end_offset 
                        WHEN -1 THEN DATALENGTH(st.text)
                        ELSE qs.statement_end_offset 
                    END - qs.statement_start_offset) / 2) + 1) AS queryText,
                qs.execution_count AS executionCount,
                CAST(qs.total_elapsed_time / 1000000.0 AS DECIMAL(18,2)) AS totalElapsedSeconds,
                CAST(qs.total_elapsed_time / qs.execution_count / 1000000.0 AS DECIMAL(18,4)) AS avgElapsedSeconds,
                CAST(qs.total_worker_time / 1000000.0 AS DECIMAL(18,2)) AS totalCpuSeconds,
                CAST(qs.total_logical_reads AS BIGINT) AS totalLogicalReads,
                qs.last_execution_time AS lastExecutionTime
            FROM sys.dm_exec_query_stats qs
            CROSS APPLY sys.dm_exec_sql_text(qs.sql_handle) st
            WHERE st.text LIKE ${quoteNString(`%${schema}%`)}
                AND qs.execution_count > 0
            ORDER BY qs.total_elapsed_time DESC
        `);

        // Wait statistics
        const waitStats = await pool.request().query(`
            SELECT TOP (${top})
                wait_type AS waitType,
                wait_time_ms AS waitTimeMs,
                CAST(wait_time_ms / 1000.0 AS DECIMAL(18,2)) AS waitTimeSeconds,
                waiting_tasks_count AS waitingTasksCount,
                CAST(wait_time_ms * 100.0 / SUM(wait_time_ms) OVER() AS DECIMAL(5,2)) AS waitPercent
            FROM sys.dm_os_wait_stats
            WHERE wait_type NOT LIKE '%SLEEP%'
                AND wait_type NOT LIKE '%IDLE%'
                AND wait_type NOT LIKE '%QUEUE%'
                AND waiting_tasks_count > 0
            ORDER BY wait_time_ms DESC
        `);

        return {
            success: true,
            data: {
                schema,
                slowProcedures: {
                    description: 'Stored procedures with highest execution time',
                    recommendations: slowProcedures.recordset,
                },
                topQueries: {
                    description: 'Queries consuming most resources',
                    recommendations: topQueries.recordset,
                },
                waitStats: {
                    description: 'Top wait types indicating bottlenecks',
                    recommendations: waitStats.recordset,
                },
            },
        };
    } catch (err) {
        return mapSqlError(err, 'Analyze query performance');
    }
}
