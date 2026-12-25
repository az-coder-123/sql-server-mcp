import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteNString } from '../utils/sqlQuote';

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
