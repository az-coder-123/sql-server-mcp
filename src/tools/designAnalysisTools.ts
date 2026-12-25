import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteNString } from '../utils/sqlQuote';
import { findForeignKeyCycles } from './foreignKeyCycles';
import { normalizationQueries, scoreTable, TableShape } from './normalizationHeuristics';

const relationshipsSql = (schema: string) => `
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
    ORDER BY parentTable, referencedTable`;

interface RelationshipRow {
    parentSchema: string;
    parentTable: string;
    parentColumn: string;
    referencedSchema: string;
    referencedTable: string;
    referencedColumn: string;
    constraintName: string;
    deleteAction: string;
    updateAction: string;
}

/**
 * Detect circular dependencies in foreign key relationships
 */
export async function detectCircularDependencies(schema: string = 'dbo'): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const relationships = (await pool.request().query<RelationshipRow>(relationshipsSql(schema))).recordset;
        const cycles = findForeignKeyCycles(relationships);
        return {
            success: true,
            data: {
                schema,
                hasCircularDependencies: cycles.length > 0,
                circularDependencies: cycles,
                summary:
                    cycles.length > 0
                        ? `Found ${cycles.length} circular dependency(ies) in schema '${schema}'`
                        : `No circular dependencies found in schema '${schema}'`,
                allRelationships: relationships,
            },
        };
    } catch (err) {
        return mapSqlError(err, 'Detect circular dependencies');
    }
}

/**
 * Analyze normalization level of tables (heuristic approach)
 */
export async function analyzeNormalizationLevel(schema: string = 'dbo', tableName?: string): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const queries = normalizationQueries(schema, tableName);
        const run = async <T>(sql: string) => (await pool.request().query<T>(sql)).recordset;
        const tables = await run<TableShape>(queries.tables);
        const repeatingGroups = await run<{ tableName: string; potentialRepeatingColumns: string }>(queries.repeatingGroups);
        const compositeKeys = await run<{ tableName: string; keyColumns: string; totalColumns: number }>(queries.compositeKeys);

        const flagged = new Set(repeatingGroups.map((rg) => rg.tableName));
        const analysis = tables.map((table) => scoreTable(table, flagged.has(table.tableName)));
        return {
            success: true,
            data: {
                schema,
                analyzedTables: analysis.length,
                potentialRepeatingGroups: repeatingGroups,
                tablesWithCompositeKeys: compositeKeys,
                analysis,
                summary: `Analyzed ${analysis.length} table(s) in schema '${schema}'`,
            },
        };
    } catch (err) {
        return mapSqlError(err, 'Analyze normalization level');
    }
}
