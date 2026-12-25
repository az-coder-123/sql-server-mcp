import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteNString } from '../utils/sqlQuote';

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
