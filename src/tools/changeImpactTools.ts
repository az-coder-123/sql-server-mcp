import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteNString } from '../utils/sqlQuote';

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
