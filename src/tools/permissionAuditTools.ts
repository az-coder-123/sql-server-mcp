import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteNString } from '../utils/sqlQuote';

/** Database users and groups, excluding fixed roles and built-in principals. */
const PRINCIPAL_FILTER = `dp.type IN ('S', 'U', 'G')
    AND dp.is_fixed_role = 0
    AND dp.name NOT IN ('dbo', 'guest', 'INFORMATION_SCHEMA', 'sys', 'public')`;

const HIGH_PRIVILEGE_ROLES = ['db_owner', 'db_securityadmin', 'db_accessadmin', 'db_ddladmin'];

const usersSql = (userFilter: string) => `
    SELECT
        dp.name AS userName,
        dp.type_desc AS userType,
        dp.default_schema_name AS defaultSchema,
        dp.create_date AS createdAt,
        dp.modify_date AS modifiedAt,
        dp.authentication_type_desc AS authenticationType,
        CASE WHEN dp.is_fixed_role = 1 THEN 'Yes' ELSE 'No' END AS isFixedRole
    FROM sys.database_principals dp
    WHERE ${PRINCIPAL_FILTER}
        ${userFilter}
    ORDER BY dp.name`;

const roleMembershipsSql = (userFilter: string) => `
    SELECT
        dp.name AS userName,
        r.name AS roleName,
        r.is_fixed_role AS isFixedRole
    FROM sys.database_role_members drm
    INNER JOIN sys.database_principals dp ON drm.member_principal_id = dp.principal_id
    INNER JOIN sys.database_principals r ON drm.role_principal_id = r.principal_id
    WHERE ${PRINCIPAL_FILTER}
        ${userFilter}
    ORDER BY dp.name, r.name`;

const explicitPermissionsSql = (userFilter: string) => `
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
    LEFT JOIN sys.objects o ON p.class = 1 AND p.major_id = o.object_id
    WHERE ${PRINCIPAL_FILTER}
        ${userFilter}
    ORDER BY dp.name, o.name, p.permission_name`;

/** Users mapped to no server login (type S/U only: groups have no SID mapping to check). */
const orphanedUsersSql = (userFilter: string) => `
    SELECT
        dp.name AS userName,
        dp.sid,
        dp.type_desc AS userType
    FROM sys.database_principals dp
    LEFT JOIN sys.server_principals sp ON dp.sid = sp.sid
    WHERE ${PRINCIPAL_FILTER}
        AND dp.type IN ('S', 'U')
        AND sp.sid IS NULL
        ${userFilter}`;

type Row = Record<string, unknown>;

interface AuditRows {
    users: Row[];
    roleMemberships: Row[];
    explicitPermissions: Row[];
    orphanedUsers: Row[];
}

function buildAuditReport(userName: string | undefined, rows: AuditRows) {
    const highPrivilege = rows.roleMemberships.filter((rm) => HIGH_PRIVILEGE_ROLES.includes(rm.roleName as string));
    const withGrantOption = rows.explicitPermissions.filter((p) => p.permissionState === 'GRANT_WITH_GRANT_OPTION');
    return {
        filter: userName || 'All users',
        summary: {
            totalUsers: rows.users.length,
            highPrivilegeUsers: highPrivilege.length,
            usersWithGrantOption: withGrantOption.length,
            orphanedUsers: rows.orphanedUsers.length,
        },
        users: rows.users,
        roleMemberships: rows.roleMemberships,
        explicitPermissions: rows.explicitPermissions,
        highPrivilegeUsers: highPrivilege.map((u) => ({ userName: u.userName, roleName: u.roleName, isFixedRole: u.isFixedRole })),
        usersWithGrantOption: withGrantOption.map((u) => ({ userName: u.userName, objectName: u.objectName, permissionName: u.permissionName })),
        orphanedUsers: rows.orphanedUsers,
        recommendations: generateSecurityRecommendations(
            highPrivilege.length,
            withGrantOption.length,
            rows.orphanedUsers.length,
            rows.users.length
        ),
    };
}

/**
 * Audit user permissions for security analysis
 */
export async function auditUserPermissions(userName?: string): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const userFilter = userName ? `AND dp.name = ${quoteNString(userName)}` : '';
        const run = async (sql: string) => (await pool.request().query<Row>(sql)).recordset;
        const rows: AuditRows = {
            users: await run(usersSql(userFilter)),
            roleMemberships: await run(roleMembershipsSql(userFilter)),
            explicitPermissions: await run(explicitPermissionsSql(userFilter)),
            orphanedUsers: await run(orphanedUsersSql(userFilter)),
        };
        return { success: true, data: buildAuditReport(userName, rows) };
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
