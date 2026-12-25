import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteNString, toSqlInt } from '../utils/sqlQuote';

/**
 * Find unused stored procedures (not executed recently or never executed)
 */
export async function findUnusedStoredProcedures(
    schema: string = 'dbo',
    unusedDays: number = 30
): Promise<ToolResult> {
    try {
        const days = toSqlInt(unusedDays, 30, 1, 36500);
        const pool = await getPool();

        // Get all stored procedures with their execution stats
        const procedures = await pool.request().query(`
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
            ORDER BY 
                CASE 
                    WHEN ps.execution_count IS NULL THEN 0
                    WHEN ps.last_execution_time IS NULL THEN 0
                    ELSE ps.execution_count
                END ASC,
                ps.last_execution_time ASC
        `);

        // Categorize procedures
        const neverExecuted = procedures.recordset.filter((p: Record<string, unknown>) => p.usageStatus === 'Never Executed');
        const unused = procedures.recordset.filter((p: Record<string, unknown>) => (p.usageStatus as string).startsWith('Unused'));
        const active = procedures.recordset.filter((p: Record<string, unknown>) => p.usageStatus === 'Active');

        // Get procedure parameters for context
        const procedureParams = await pool.request().query(`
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
            ORDER BY pr.name, p.parameter_id
        `);

        return {
            success: true,
            data: {
                schema,
                unusedDaysThreshold: unusedDays,
                summary: {
                    total: procedures.recordset.length,
                    neverExecuted: neverExecuted.length,
                    unused: unused.length,
                    active: active.length,
                },
                neverExecuted: neverExecuted.map((p: Record<string, unknown>) => ({
                    procedureName: p.procedureName,
                    createdAt: p.createdAt,
                    modifiedAt: p.modifiedAt,
                    daysSinceCreation: Math.floor((Date.now() - new Date(p.createdAt as string).getTime()) / (1000 * 60 * 60 * 24)),
                })),
                unused: unused.map((p: Record<string, unknown>) => ({
                    procedureName: p.procedureName,
                    executionCount: p.executionCount,
                    lastExecutionTime: p.lastExecutionTime,
                    daysSinceLastUse: p.daysSinceLastUse,
                })),
                active: active.map((p: Record<string, unknown>) => ({
                    procedureName: p.procedureName,
                    executionCount: p.executionCount,
                    lastExecutionTime: p.lastExecutionTime,
                })),
                procedureParameters: procedureParams.recordset,
                recommendations: generateUnusedProcRecommendations(neverExecuted.length, unused.length, procedures.recordset.length),
            },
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

/**
 * Audit user permissions for security analysis
 */
export async function auditUserPermissions(
    userName?: string
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        const userFilter = userName ? `AND dp.name = ${quoteNString(userName)}` : '';

        // Get all database users and their roles
        const users = await pool.request().query(`
            SELECT 
                dp.name AS userName,
                dp.type_desc AS userType,
                dp.default_schema_name AS defaultSchema,
                dp.create_date AS createdAt,
                dp.modify_date AS modifiedAt,
                dp.authentication_type_desc AS authenticationType,
                CASE WHEN dp.is_fixed_role = 1 THEN 'Yes' ELSE 'No' END AS isFixedRole
            FROM sys.database_principals dp
            WHERE dp.type IN ('S', 'U', 'G')  -- SQL user, Windows user, Windows group
                AND dp.is_fixed_role = 0
                AND dp.name NOT IN ('dbo', 'guest', 'INFORMATION_SCHEMA', 'sys', 'public')
                ${userFilter}
            ORDER BY dp.name
        `);

        // Get role memberships
        const roleMemberships = await pool.request().query(`
            SELECT 
                dp.name AS userName,
                r.name AS roleName,
                r.is_fixed_role AS isFixedRole
            FROM sys.database_role_members drm
            INNER JOIN sys.database_principals dp ON drm.member_principal_id = dp.principal_id
            INNER JOIN sys.database_principals r ON drm.role_principal_id = r.principal_id
            WHERE dp.type IN ('S', 'U', 'G')
                AND dp.is_fixed_role = 0
                AND dp.name NOT IN ('dbo', 'guest', 'INFORMATION_SCHEMA', 'sys')
                ${userFilter}
            ORDER BY dp.name, r.name
        `);

        // Get explicit permissions (GRANT, DENY)
        const explicitPermissions = await pool.request().query(`
            SELECT 
                dp.name AS userName,
                dp.type_desc AS userType,
                o.name AS objectName,
                o.type_desc AS objectType,
                p.permission_name AS permissionName,
                p.state_desc AS permissionState,
                p.class_desc AS permissionScope
            FROM sys.database_permissions p
            INNER JOIN sys.database_principals dp ON p.grantee_principal_id = dp.principal_id
            LEFT JOIN sys.objects o ON p.major_id = o.object_id
            WHERE dp.type IN ('S', 'U', 'G')
                AND dp.is_fixed_role = 0
                AND dp.name NOT IN ('dbo', 'guest', 'INFORMATION_SCHEMA', 'sys', 'public')
                ${userFilter}
            ORDER BY dp.name, o.name, p.permission_name
        `);

        // Find high-privilege users
        const highPrivUsers = roleMemberships.recordset.filter((rm: Record<string, unknown>) => 
            ['db_owner', 'db_securityadmin', 'db_accessadmin', 'db_ddladmin'].includes(rm.roleName as string)
        );

        // Find users with GRANT OPTION
        const usersWithGrantOption = explicitPermissions.recordset.filter((p: Record<string, unknown>) => 
            p.permissionState === 'GRANT_WITH_GRANT_OPTION'
        );

        // Find orphaned users (no login)
        const orphanedUsers = await pool.request().query(`
            SELECT 
                dp.name AS userName,
                dp.sid,
                dp.type_desc AS userType
            FROM sys.database_principals dp
            LEFT JOIN sys.server_principals sp ON dp.sid = sp.sid
            WHERE dp.type IN ('S', 'U')
                AND sp.sid IS NULL
                AND dp.name NOT IN ('dbo', 'guest', 'INFORMATION_SCHEMA', 'sys', 'public')
                AND dp.is_fixed_role = 0
                ${userFilter}
        `);

        return {
            success: true,
            data: {
                filter: userName || 'All users',
                summary: {
                    totalUsers: users.recordset.length,
                    highPrivilegeUsers: highPrivUsers.length,
                    usersWithGrantOption: usersWithGrantOption.length,
                    orphanedUsers: orphanedUsers.recordset.length,
                },
                users: users.recordset,
                roleMemberships: roleMemberships.recordset,
                explicitPermissions: explicitPermissions.recordset,
                highPrivilegeUsers: highPrivUsers.map((u: Record<string, unknown>) => ({
                    userName: u.userName,
                    roleName: u.roleName,
                    isFixedRole: u.isFixedRole,
                })),
                usersWithGrantOption: usersWithGrantOption.map((u: Record<string, unknown>) => ({
                    userName: u.userName,
                    objectName: u.objectName,
                    permissionName: u.permissionName,
                })),
                orphanedUsers: orphanedUsers.recordset,
                recommendations: generateSecurityRecommendations(
                    highPrivUsers.length,
                    usersWithGrantOption.length,
                    orphanedUsers.recordset.length,
                    users.recordset.length
                ),
            },
        };
    } catch (err) {
        return mapSqlError(err, 'Audit user permissions');
    }
}

function generateSecurityRecommendations(
    highPrivCount: number,
    grantOptionCount: number,
    orphanedCount: number,
    totalUsers: number
): string[] {
    const recommendations: string[] = [];

    if (highPrivCount > 0) {
        recommendations.push(`🔴 ${highPrivCount} user(s) have HIGH PRIVILEGE roles (db_owner, etc.) - Review and minimize`);
    }

    if (grantOptionCount > 0) {
        recommendations.push(`🔴 ${grantOptionCount} permission(s) granted WITH GRANT OPTION - Security risk, review carefully`);
    }

    if (orphanedCount > 0) {
        recommendations.push(`⚠️ ${orphanedCount} orphaned user(s) - No matching login, should be cleaned up`);
    }

    const highPrivPercent = (highPrivCount / totalUsers) * 100;
    if (highPrivPercent > 20) {
        recommendations.push(`⚠️ ${Math.round(highPrivPercent)}% of users have high privileges - Consider principle of least privilege`);
    }

    if (highPrivCount === 0 && grantOptionCount === 0 && orphanedCount === 0) {
        recommendations.push('✅ No major security issues found');
    }

    return recommendations;
}