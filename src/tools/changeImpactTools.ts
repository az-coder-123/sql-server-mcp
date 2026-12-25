import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteNString } from '../utils/sqlQuote';

/** OBJECT_ID of the table, its schema and name quoted as N'' literals. */
const tableId = (schema: string, table: string) => `OBJECT_ID(QUOTENAME(${quoteNString(schema)}) + '.' + QUOTENAME(${quoteNString(table)}))`;

/** Views, procedures, functions and triggers whose definition references the table. */
const dependentObjectsSql = (id: string) => `
    SELECT DISTINCT
        SCHEMA_NAME(o.schema_id) AS referencingSchema,
        o.name AS referencingObject,
        o.type_desc AS objectType,
        sed.referenced_entity_name AS referencedEntity
    FROM sys.sql_expression_dependencies sed
    INNER JOIN sys.objects o ON sed.referencing_id = o.object_id
    WHERE sed.referenced_id = ${id}
    ORDER BY o.type_desc, o.name`;

/** One row per column of each foreign key that references the table. */
const foreignKeysSql = (id: string) => `
    SELECT
        OBJECT_NAME(fk.parent_object_id) AS dependentTable,
        COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS dependentColumn,
        fk.name AS constraintName,
        fk.delete_referential_action_desc AS onDelete,
        fk.update_referential_action_desc AS onUpdate
    FROM sys.foreign_keys fk
    INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
    WHERE fk.referenced_object_id = ${id}`;

/** One row per foreign key that references the table. */
const referencingTablesSql = (id: string) => `
    SELECT
        OBJECT_NAME(fk.parent_object_id) AS referencingTable,
        OBJECT_SCHEMA_NAME(fk.parent_object_id) AS referencingSchema,
        fk.name AS constraintName,
        fk.delete_referential_action_desc AS cascadeAction
    FROM sys.foreign_keys fk
    WHERE fk.referenced_object_id = ${id}`;

type Row = Record<string, unknown>;

/** Weighted score: view 2, procedure 3, referencing foreign key 5; above 10 Medium, above 20 High. */
function scoreImpact(dependentObjects: Row[], referencingTables: Row[]) {
    const dependentViews = dependentObjects.filter((o) => o.objectType === 'VIEW').length;
    const dependentStoredProcedures = dependentObjects.filter((o) => o.objectType === 'SQL_STORED_PROCEDURE').length;
    const foreignKeyReferences = referencingTables.length;
    const impactScore = dependentViews * 2 + dependentStoredProcedures * 3 + foreignKeyReferences * 5;
    const riskLevel = impactScore > 20 ? 'High' : impactScore > 10 ? 'Medium' : 'Low';
    return { riskLevel, impactScore, dependentViews, dependentStoredProcedures, foreignKeyReferences };
}

/**
 * Analyze impact of schema changes (dependency impact analysis)
 */
export async function analyzeSchemaChangeImpact(schema: string = 'dbo', tableName: string): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const id = tableId(schema, tableName);
        const run = async (sql: string) => (await pool.request().query<Row>(sql)).recordset;
        const dependentObjects = await run(dependentObjectsSql(id));
        const foreignKeys = await run(foreignKeysSql(id));
        const referencingTables = await run(referencingTablesSql(id));
        const impact = scoreImpact(dependentObjects, referencingTables);
        return {
            success: true,
            data: {
                schema,
                tableName,
                impactAnalysis: impact,
                dependentObjects,
                foreignKeys,
                referencingTables,
                recommendations: generateChangeRecommendations(
                    impact.riskLevel,
                    impact.dependentViews,
                    impact.dependentStoredProcedures,
                    impact.foreignKeyReferences
                ),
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
