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

/**
 * Detect circular dependencies in foreign key relationships
 */
export async function detectCircularDependencies(
    schema: string = 'dbo'
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        // Build FK dependency graph and find cycles
        const result = await pool.request().query(`
            WITH FKGraph AS (
                -- Base: direct FK relationships
                SELECT 
                    OBJECT_SCHEMA_NAME(fk.parent_object_id) AS parentSchema,
                    OBJECT_NAME(fk.parent_object_id) AS parentTable,
                    OBJECT_SCHEMA_NAME(fk.referenced_object_id) AS referencedSchema,
                    OBJECT_NAME(fk.referenced_object_id) AS referencedTable,
                    fk.name AS constraintName,
                    1 AS level,
                    CAST(OBJECT_NAME(fk.parent_object_id) + ' -> ' + OBJECT_NAME(fk.referenced_object_id) AS NVARCHAR(MAX)) AS path
                FROM sys.foreign_keys fk
                WHERE OBJECT_SCHEMA_NAME(fk.parent_object_id) = ${quoteNString(schema)}
                
                UNION ALL
                
                -- Recursive: follow the chain
                SELECT 
                    fg.parentSchema,
                    fg.parentTable,
                    OBJECT_SCHEMA_NAME(fk.referenced_object_id) AS referencedSchema,
                    OBJECT_NAME(fk.referenced_object_id) AS referencedTable,
                    fk.name AS constraintName,
                    fg.level + 1,
                    CAST(fg.path + ' -> ' + OBJECT_NAME(fk.referenced_object_id) AS NVARCHAR(MAX))
                FROM FKGraph fg
                INNER JOIN sys.foreign_keys fk 
                    ON fg.referencedTable = OBJECT_NAME(fk.parent_object_id)
                    AND fg.referencedSchema = OBJECT_SCHEMA_NAME(fk.parent_object_id)
                WHERE fg.level < 10  -- Prevent infinite recursion
                    AND fg.path NOT LIKE '%' + OBJECT_NAME(fk.referenced_object_id) + '%'  -- Prevent revisiting
            )
            SELECT DISTINCT
                parentSchema,
                parentTable,
                referencedSchema,
                referencedTable,
                constraintName,
                level,
                path
            FROM FKGraph
            WHERE parentTable = referencedTable  -- Circular dependency found
                OR path LIKE '%' + parentTable + '%'  -- Cycle detected
            ORDER BY level, parentTable
        `);

        // Also get all FK relationships for context
        const allRelationships = await pool.request().query(`
            SELECT 
                OBJECT_SCHEMA_NAME(fk.parent_object_id) AS parentSchema,
                OBJECT_NAME(fk.parent_object_id) AS parentTable,
                COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS parentColumn,
                OBJECT_SCHEMA_NAME(fk.referenced_object_id) AS referencedSchema,
                OBJECT_NAME(fk.referenced_object_id) AS referencedTable,
                COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) AS referencedColumn,
                fk.name AS constraintName,
                fk.delete_referential_action_desc AS deleteAction,
                fk.update_referential_action_desc AS updateAction
            FROM sys.foreign_keys fk
            INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
            WHERE OBJECT_SCHEMA_NAME(fk.parent_object_id) = ${quoteNString(schema)}
                OR OBJECT_SCHEMA_NAME(fk.referenced_object_id) = ${quoteNString(schema)}
            ORDER BY parentTable, referencedTable
        `);

        const hasCircularDeps = result.recordset.length > 0;

        return {
            success: true,
            data: {
                schema,
                hasCircularDependencies: hasCircularDeps,
                circularDependencies: hasCircularDeps ? result.recordset : [],
                summary: hasCircularDeps
                    ? `Found ${result.recordset.length} circular dependency(ies) in schema '${schema}'`
                    : `No circular dependencies found in schema '${schema}'`,
                allRelationships: allRelationships.recordset,
            },
        };
    } catch (err) {
        return mapSqlError(err, 'Detect circular dependencies');
    }
}

/**
 * Analyze normalization level of tables (heuristic approach)
 */
export async function analyzeNormalizationLevel(
    schema: string = 'dbo',
    tableName?: string
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        const tableFilter = tableName 
            ? `AND t.name = ${quoteNString(tableName)}`
            : '';

        // Get tables with potential normalization issues
        const tables = await pool.request().query(`
            SELECT 
                t.name AS tableName,
                COUNT(c.column_id) AS columnCount,
                SUM(CASE WHEN c.is_nullable = 1 THEN 1 ELSE 0 END) AS nullableColumns,
                SUM(CASE WHEN ty.name IN ('varchar', 'nvarchar', 'char', 'nchar') THEN 1 ELSE 0 END) AS stringColumns,
                SUM(CASE WHEN ty.name IN ('varchar', 'nvarchar') AND c.max_length > 500 THEN 1 ELSE 0 END) AS largeTextColumns,
                (SELECT COUNT(*) FROM sys.indexes i WHERE i.object_id = t.object_id AND i.is_primary_key = 0) AS nonClusteredIndexes
            FROM sys.tables t
            INNER JOIN sys.columns c ON t.object_id = c.object_id
            INNER JOIN sys.types ty ON c.user_type_id = ty.user_type_id
            WHERE OBJECT_SCHEMA_NAME(t.object_id) = ${quoteNString(schema)}
                ${tableFilter}
            GROUP BY t.object_id, t.name
        `);

        // Check for potential 1NF violations (repeating group patterns)
        const potentialRepeatingGroups = await pool.request().query(`
            SELECT 
                t.name AS tableName,
                STRING_AGG(c.name, ', ') AS potentialRepeatingColumns
            FROM sys.tables t
            INNER JOIN sys.columns c ON t.object_id = c.object_id
            WHERE OBJECT_SCHEMA_NAME(t.object_id) = ${quoteNString(schema)}
                ${tableFilter}
                AND (
                    c.name LIKE '%1' OR c.name LIKE '%2' OR c.name LIKE '%3'
                    OR c.name LIKE '%_A' OR c.name LIKE '%_B' OR c.name LIKE '%_C'
                    OR c.name LIKE 'col%' OR c.name LIKE 'field%'
                )
            GROUP BY t.name
            HAVING COUNT(*) >= 3
        `);

        // Check for potential 2NF/3NF violations (columns dependent on non-key columns)
        const tablesWithCompositeKeys = await pool.request().query(`
            SELECT 
                t.name AS tableName,
                STRING_AGG(COL_NAME(ic.object_id, ic.key_ordinal), ', ') AS keyColumns,
                COUNT(DISTINCT c.column_id) AS totalColumns
            FROM sys.tables t
            INNER JOIN sys.indexes i ON t.object_id = i.object_id AND i.is_primary_key = 1
            INNER JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
            INNER JOIN sys.columns c ON t.object_id = c.object_id
            WHERE OBJECT_SCHEMA_NAME(t.object_id) = ${quoteNString(schema)}
                ${tableFilter}
            GROUP BY t.name
            HAVING COUNT(DISTINCT ic.index_column_id) >= 2  -- Composite keys
        `);

        // Analyze each table for normalization issues
        const analysisResults = tables.recordset.map((table: Record<string, unknown>) => {
            const issues: string[] = [];
            let score = 100;

            // Check 1NF
            if (potentialRepeatingGroups.recordset.find((rg: Record<string, unknown>) => rg.tableName === table.tableName)) {
                issues.push('⚠️ Potential 1NF violation: Possible repeating group columns detected');
                score -= 20;
            }

            // Check for nullable columns (not necessarily a violation, but worth noting)
            const nullableRatio = (table.nullableColumns as number) / (table.columnCount as number);
            if (nullableRatio > 0.5) {
                issues.push(`⚠️ High nullable column ratio (${Math.round(nullableRatio * 100)}%): May indicate incomplete data model`);
                score -= 10;
            }

            // Check for large text columns (potential denormalization)
            if ((table.largeTextColumns as number) > 2) {
                issues.push(`⚠️ Multiple large text columns (${table.largeTextColumns}): Consider separate table for LOB data`);
                score -= 15;
            }

            // Check for wide tables (too many columns)
            if ((table.columnCount as number) > 30) {
                issues.push(`⚠️ Wide table (${table.columnCount} columns): Consider vertical partitioning`);
                score -= 10;
            }

            return {
                tableName: table.tableName,
                columnCount: table.columnCount,
                nullableColumns: table.nullableColumns,
                stringColumns: table.stringColumns,
                largeTextColumns: table.largeTextColumns,
                normalizationScore: Math.max(0, score),
                issues,
                status: score >= 80 ? 'Good' : score >= 60 ? 'Fair' : 'Needs Review',
            };
        });

        return {
            success: true,
            data: {
                schema,
                analyzedTables: analysisResults.length,
                potentialRepeatingGroups: potentialRepeatingGroups.recordset,
                tablesWithCompositeKeys: tablesWithCompositeKeys.recordset,
                analysis: analysisResults,
                summary: `Analyzed ${analysisResults.length} table(s) in schema '${schema}'`,
            },
        };
    } catch (err) {
        return mapSqlError(err, 'Analyze normalization level');
    }
}

/**
 * Analyze impact of schema changes (dependency impact analysis)
 */
export async function analyzeSchemaChangeImpact(
    schema: string = 'dbo',
    tableName: string
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        // Find all objects that depend on this table
        const dependentObjects = await pool.request().query(`
            SELECT 
                OBJECT_SCHEMA_NAME(referencing_id) AS referencingSchema,
                OBJECT_NAME(referencing_id) AS referencingObject,
                o.type_desc AS objectType,
                sed.referenced_entity_name AS referencedEntity
            FROM sys.sql_expression_dependencies sed
            INNER JOIN sys.objects o ON sed.referencing_id = o.object_id
            WHERE sed.referenced_entity_name = ${quoteNString(tableName)}
                AND OBJECT_SCHEMA_NAME(referencing_id) = ${quoteNString(schema)}
            ORDER BY o.type_desc, OBJECT_NAME(referencing_id)
        `);

        // Find foreign key dependencies
        const foreignKeys = await pool.request().query(`
            SELECT 
                OBJECT_NAME(fk.parent_object_id) AS dependentTable,
                COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS dependentColumn,
                fk.name AS constraintName,
                fk.delete_referential_action_desc AS onDelete,
                fk.update_referential_action_desc AS onUpdate
            FROM sys.foreign_keys fk
            INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
            WHERE OBJECT_NAME(fk.referenced_object_id) = ${quoteNString(tableName)}
                AND OBJECT_SCHEMA_NAME(fk.referenced_object_id) = ${quoteNString(schema)}
        `);

        // Find tables that reference this table (reverse FK)
        const referencingTables = await pool.request().query(`
            SELECT 
                OBJECT_NAME(fk.parent_object_id) AS referencingTable,
                OBJECT_SCHEMA_NAME(fk.parent_object_id) AS referencingSchema,
                fk.name AS constraintName,
                fk.delete_referential_action_desc AS cascadeAction
            FROM sys.foreign_keys fk
            WHERE OBJECT_NAME(fk.referenced_object_id) = ${quoteNString(tableName)}
                AND OBJECT_SCHEMA_NAME(fk.referenced_object_id) = ${quoteNString(schema)}
        `);

        // Calculate impact score
        const viewCount = dependentObjects.recordset.filter((o: Record<string, unknown>) => o.objectType === 'VIEW').length;
        const spCount = dependentObjects.recordset.filter((o: Record<string, unknown>) => o.objectType === 'SQL_STORED_PROCEDURE').length;
        const fkCount = referencingTables.recordset.length;
        
        const impactScore = (viewCount * 2) + (spCount * 3) + (fkCount * 5);
        const riskLevel = impactScore > 20 ? 'High' : impactScore > 10 ? 'Medium' : 'Low';

        return {
            success: true,
            data: {
                schema,
                tableName,
                impactAnalysis: {
                    riskLevel,
                    impactScore,
                    dependentViews: viewCount,
                    dependentStoredProcedures: spCount,
                    foreignKeyReferences: fkCount,
                },
                dependentObjects: dependentObjects.recordset,
                foreignKeys: foreignKeys.recordset,
                referencingTables: referencingTables.recordset,
                recommendations: generateChangeRecommendations(riskLevel, viewCount, spCount, fkCount),
            },
        };
    } catch (err) {
        return mapSqlError(err, 'Analyze schema change impact');
    }
}

function generateChangeRecommendations(
    riskLevel: string,
    viewCount: number,
    spCount: number,
    fkCount: number
): string[] {
    const recommendations: string[] = [];

    if (riskLevel === 'High') {
        recommendations.push('🔴 HIGH RISK: Consider creating a migration script with rollback plan');
        recommendations.push('🔴 Test changes in development environment first');
    }

    if (fkCount > 0) {
        recommendations.push(`⚠️ ${fkCount} foreign key(s) reference this table - review cascade actions`);
        recommendations.push('⚠️ Consider disabling FK constraints during migration');
    }

    if (spCount > 0) {
        recommendations.push(`⚠️ ${spCount} stored procedure(s) depend on this table - may need code updates`);
    }

    if (viewCount > 0) {
        recommendations.push(`⚠️ ${viewCount} view(s) reference this table - may need to be refreshed`);
    }

    if (riskLevel === 'Low') {
        recommendations.push('✅ Low impact - Safe to proceed with changes');
    }

    return recommendations;
}