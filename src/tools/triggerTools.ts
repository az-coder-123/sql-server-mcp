import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteNString } from '../utils/sqlQuote';

/**
 * List all triggers in the database
 */
export async function listTriggers(
    schema: string = 'dbo'
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        // Get all triggers with details
        const triggers = await pool.request().query(`
            SELECT 
                tr.name AS triggerName,
                OBJECT_NAME(tr.parent_id) AS parentTable,
                s.name AS schemaName,
                tr.type_desc AS triggerType,
                CASE 
                    WHEN tr.is_instead_of_trigger = 1 THEN 'INSTEAD OF'
                    ELSE 'AFTER'
                END AS timingType,
                CASE WHEN OBJECTPROPERTY(tr.object_id, 'ExecIsInsertTrigger') = 1 THEN 'INSERT' ELSE '' END +
                CASE WHEN OBJECTPROPERTY(tr.object_id, 'ExecIsUpdateTrigger') = 1 THEN ', UPDATE' ELSE '' END +
                CASE WHEN OBJECTPROPERTY(tr.object_id, 'ExecIsDeleteTrigger') = 1 THEN ', DELETE' ELSE '' END AS triggerEvents,
                tr.is_disabled AS isDisabled,
                tr.is_not_for_replication AS isNotForReplication,
                tr.create_date AS createdAt,
                tr.modify_date AS modifiedAt,
                m.definition AS triggerDefinition
            FROM sys.triggers tr
            INNER JOIN sys.objects o ON tr.parent_id = o.object_id
            INNER JOIN sys.schemas s ON o.schema_id = s.schema_id
            LEFT JOIN sys.sql_modules m ON tr.object_id = m.object_id
            WHERE tr.is_ms_shipped = 0
                AND s.name = ${quoteNString(schema)}
            ORDER BY OBJECT_NAME(tr.parent_id), tr.name
        `);

        // Get trigger dependencies (what tables the trigger references)
        const triggerDependencies = await pool.request().query(`
            SELECT 
                tr.name AS triggerName,
                OBJECT_NAME(tr.parent_id) AS parentTable,
                sed.referenced_entity_name AS referencedTable
            FROM sys.triggers tr
            INNER JOIN sys.objects o ON tr.parent_id = o.object_id
            INNER JOIN sys.schemas s ON o.schema_id = s.schema_id
            LEFT JOIN sys.sql_expression_dependencies sed ON tr.object_id = sed.referencing_id
            WHERE tr.is_ms_shipped = 0
                AND s.name = ${quoteNString(schema)}
            ORDER BY tr.name, sed.referenced_entity_name
        `);

        // Group triggers by table
        const triggersByTable: Record<string, Array<Record<string, unknown>>> = {};
        for (const trigger of triggers.recordset) {
            const tableName = trigger.parentTable as string;
            if (!triggersByTable[tableName]) {
                triggersByTable[tableName] = [];
            }
            triggersByTable[tableName].push(trigger);
        }

        // Count by status
        const enabledCount = triggers.recordset.filter((t: Record<string, unknown>) => !t.isDisabled).length;
        const disabledCount = triggers.recordset.filter((t: Record<string, unknown>) => t.isDisabled).length;

        return {
            success: true,
            data: {
                schema,
                summary: {
                    totalTriggers: triggers.recordset.length,
                    enabled: enabledCount,
                    disabled: disabledCount,
                    tablesWithTriggers: Object.keys(triggersByTable).length,
                },
                triggersByTable,
                allTriggers: triggers.recordset.map((t: Record<string, unknown>) => ({
                    triggerName: t.triggerName,
                    parentTable: t.parentTable,
                    timingType: t.timingType,
                    triggerEvents: (t.triggerEvents as string).replace(/^, /, ''),
                    isDisabled: t.isDisabled,
                    createdAt: t.createdAt,
                    modifiedAt: t.modifiedAt,
                    hasDefinition: !!t.triggerDefinition,
                })),
                triggerDependencies: triggerDependencies.recordset,
                recommendations: generateTriggerRecommendations(triggers.recordset),
            },
        };
    } catch (err) {
        return mapSqlError(err, 'List triggers');
    }
}

function generateTriggerRecommendations(triggers: Array<Record<string, unknown>>): string[] {
    const recommendations: string[] = [];

    const disabledCount = triggers.filter((t: Record<string, unknown>) => t.isDisabled).length;
    if (disabledCount > 0) {
        recommendations.push(`⚠️ ${disabledCount} trigger(s) are DISABLED - Review if they should be re-enabled or removed`);
    }

    const multipleTriggers = triggers.reduce((acc: Record<string, number>, t: Record<string, unknown>) => {
        const table = t.parentTable as string;
        acc[table] = (acc[table] || 0) + 1;
        return acc;
    }, {});
    
    const tablesWithMultipleTriggers = Object.entries(multipleTriggers)
        .filter(([_, count]) => (count as number) > 2)
        .map(([table]) => table);

    if (tablesWithMultipleTriggers.length > 0) {
        recommendations.push(`⚠️ Tables with many triggers (${tablesWithMultipleTriggers.join(', ')}) - Consider consolidating logic`);
    }

    if (triggers.length === 0) {
        recommendations.push('✅ No triggers found - Clean schema without trigger complexity');
    }

    return recommendations;
}
