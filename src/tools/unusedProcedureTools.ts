import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteNString, toSqlInt } from '../utils/sqlQuote';

const proceduresSql = (schema: string, days: number) => `
    SELECT
        p.name AS procedureName,
        s.name AS schemaName,
        p.create_date AS createdAt,
        p.modify_date AS modifiedAt,
        ps.execution_count AS executionCount,
        ps.last_execution_time AS lastExecutionTime,
        CASE
            WHEN ps.execution_count IS NULL THEN 'Never Executed'
            WHEN ps.last_execution_time IS NULL THEN 'Never Executed'
            WHEN ps.last_execution_time < DATEADD(DAY, -${days}, GETDATE()) THEN 'Unused (>${days} days)'
            ELSE 'Active'
        END AS usageStatus,
        DATEDIFF(DAY, ISNULL(ps.last_execution_time, p.create_date), GETDATE()) AS daysSinceLastUse
    FROM sys.procedures p
    INNER JOIN sys.schemas s ON p.schema_id = s.schema_id
    LEFT JOIN sys.dm_exec_procedure_stats ps
        ON p.object_id = ps.object_id
        AND ps.database_id = DB_ID()
    WHERE s.name = ${quoteNString(schema)}
        AND p.is_ms_shipped = 0
    ORDER BY ISNULL(ps.execution_count, 0) ASC, ps.last_execution_time ASC`;

const parametersSql = (schema: string) => `
    SELECT
        OBJECT_NAME(p.object_id) AS procedureName,
        p.name AS parameterName,
        TYPE_NAME(p.user_type_id) AS dataType,
        p.max_length AS maxLength,
        p.is_output AS isOutput
    FROM sys.parameters p
    INNER JOIN sys.procedures pr ON p.object_id = pr.object_id
    INNER JOIN sys.schemas s ON pr.schema_id = s.schema_id
    WHERE s.name = ${quoteNString(schema)}
        AND pr.is_ms_shipped = 0
    ORDER BY pr.name, p.parameter_id`;

interface ProcedureUsageRow {
    procedureName: string;
    createdAt: Date;
    modifiedAt: Date;
    executionCount: number | null;
    lastExecutionTime: Date | null;
    usageStatus: string;
    daysSinceLastUse: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Splits procedures by usage status into the never-executed, unused and active lists. */
function categorize(procedures: ProcedureUsageRow[]) {
    const neverExecuted = procedures.filter((p) => p.usageStatus === 'Never Executed');
    const unused = procedures.filter((p) => p.usageStatus.startsWith('Unused'));
    const active = procedures.filter((p) => p.usageStatus === 'Active');
    return {
        summary: { total: procedures.length, neverExecuted: neverExecuted.length, unused: unused.length, active: active.length },
        neverExecuted: neverExecuted.map((p) => ({
            procedureName: p.procedureName,
            createdAt: p.createdAt,
            modifiedAt: p.modifiedAt,
            daysSinceCreation: Math.floor((Date.now() - new Date(p.createdAt).getTime()) / DAY_MS),
        })),
        unused: unused.map((p) => ({
            procedureName: p.procedureName,
            executionCount: p.executionCount,
            lastExecutionTime: p.lastExecutionTime,
            daysSinceLastUse: p.daysSinceLastUse,
        })),
        active: active.map((p) => ({
            procedureName: p.procedureName,
            executionCount: p.executionCount,
            lastExecutionTime: p.lastExecutionTime,
        })),
        recommendations: generateUnusedProcRecommendations(neverExecuted.length, unused.length, procedures.length),
    };
}

/**
 * Find unused stored procedures (not executed recently or never executed).
 * Execution statistics live in the plan cache: they reset on restart and when plans are evicted.
 */
export async function findUnusedStoredProcedures(schema: string = 'dbo', unusedDays: number = 30): Promise<ToolResult> {
    try {
        const days = toSqlInt(unusedDays, 30, 1, 36500);
        const pool = await getPool();
        const procedures = await pool.request().query<ProcedureUsageRow>(proceduresSql(schema, days));
        const parameters = await pool.request().query(parametersSql(schema));
        const { summary, ...lists } = categorize(procedures.recordset);
        return {
            success: true,
            data: { schema, unusedDaysThreshold: unusedDays, summary, ...lists, procedureParameters: parameters.recordset },
        };
    } catch (err) {
        return mapSqlError(err, 'Find unused stored procedures');
    }
}

function generateUnusedProcRecommendations(neverExecuted: number, unused: number, total: number): string[] {
    const recommendations: string[] = [];

    if (neverExecuted > 0) {
        recommendations.push(`🔴 ${neverExecuted} stored procedure(s) NEVER executed - Consider removing or documenting why they exist`);
    }

    if (unused > 0) {
        recommendations.push(`⚠️ ${unused} stored procedure(s) unused for extended period - Verify if still needed`);
    }

    const unusedPercent = ((neverExecuted + unused) / total) * 100;
    if (unusedPercent > 30) {
        recommendations.push(`⚠️ ${Math.round(unusedPercent)}% of procedures are unused - High cleanup opportunity`);
    }

    if (neverExecuted + unused === 0) {
        recommendations.push('✅ All stored procedures appear to be actively used');
    }

    return recommendations;
}
