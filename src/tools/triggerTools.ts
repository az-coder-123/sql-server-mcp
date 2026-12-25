import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteNString } from '../utils/sqlQuote';

const triggersSql = (schema: string) => `
    SELECT
        tr.name AS triggerName,
        o.name AS parentTable,
        s.name AS schemaName,
        tr.type_desc AS triggerType,
        CASE WHEN tr.is_instead_of_trigger = 1 THEN 'INSTEAD OF' ELSE 'AFTER' END AS timingType,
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
    ORDER BY o.name, tr.name`;

/** Objects each trigger's body references. */
const dependenciesSql = (schema: string) => `
    SELECT
        tr.name AS triggerName,
        o.name AS parentTable,
        sed.referenced_entity_name AS referencedTable
    FROM sys.triggers tr
    INNER JOIN sys.objects o ON tr.parent_id = o.object_id
    INNER JOIN sys.schemas s ON o.schema_id = s.schema_id
    LEFT JOIN sys.sql_expression_dependencies sed ON tr.object_id = sed.referencing_id
    WHERE tr.is_ms_shipped = 0
        AND s.name = ${quoteNString(schema)}
    ORDER BY tr.name, sed.referenced_entity_name`;

type Row = Record<string, unknown>;

function summarizeTriggers(triggers: Row[]) {
    const triggersByTable: Record<string, Row[]> = {};
    for (const trigger of triggers) {
        (triggersByTable[trigger.parentTable as string] ??= []).push(trigger);
    }
    const disabled = triggers.filter((t) => t.isDisabled).length;
    return {
        summary: {
            totalTriggers: triggers.length,
            enabled: triggers.length - disabled,
            disabled,
            tablesWithTriggers: Object.keys(triggersByTable).length,
        },
        triggersByTable,
        allTriggers: triggers.map((t) => ({
            triggerName: t.triggerName,
            parentTable: t.parentTable,
            timingType: t.timingType,
            triggerEvents: String(t.triggerEvents ?? '').replace(/^, /, ''),
            isDisabled: t.isDisabled,
            createdAt: t.createdAt,
            modifiedAt: t.modifiedAt,
            hasDefinition: !!t.triggerDefinition,
        })),
    };
}

/**
 * List all triggers in the database
 */
export async function listTriggers(schema: string = 'dbo'): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const triggers = (await pool.request().query<Row>(triggersSql(schema))).recordset;
        const dependencies = (await pool.request().query<Row>(dependenciesSql(schema))).recordset;
        return {
            success: true,
            data: {
                schema,
                ...summarizeTriggers(triggers),
                triggerDependencies: dependencies,
                recommendations: generateTriggerRecommendations(triggers),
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
