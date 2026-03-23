import { getPool } from '../config/database';
import { DatabaseUser, ToolResult, UserPermission } from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * List all database users and roles
 */
export async function listUsers(): Promise<ToolResult> {
    try {
        const pool = await getPool();

        // Get all users
        const usersResult = await pool.request().query<{
            UserName: string;
            UserType: string;
            DefaultSchema: string;
            AuthenticationType: string;
            LoginName: string | null;
        }>(`
            SELECT
                dp.name AS UserName,
                dp.type_desc AS UserType,
                dp.default_schema_name AS DefaultSchema,
                sp.type_desc AS AuthenticationType,
                sp.name AS LoginName
            FROM sys.database_principals dp
            LEFT JOIN sys.server_principals sp ON dp.sid = sp.sid
            WHERE dp.type IN ('S', 'U', 'X', 'G', 'R', 'C', 'K', 'E')
                AND dp.is_fixed_role = 0
            ORDER BY dp.name
        `);

        const users: DatabaseUser[] = [];

        for (const row of usersResult.recordset) {
            // Get roles for this user
            const rolesResult = await pool
                .request()
                .input('user', row.UserName)
                .query<{ RoleName: string }>(`
                SELECT dp.name AS RoleName
                FROM sys.database_role_members rm
                INNER JOIN sys.database_principals dp ON rm.role_principal_id = dp.principal_id
                WHERE rm.member_principal_id = (
                    SELECT principal_id FROM sys.database_principals WHERE name = @user
                )
                ORDER BY dp.name
            `);

            const roles = rolesResult.recordset.map((r) => r.RoleName);

            users.push({
                name: row.UserName,
                type: row.UserType,
                defaultSchema: row.DefaultSchema,
                authenticationType: row.AuthenticationType,
                loginName: row.LoginName,
                roles: roles,
            });
        }

        return { success: true, data: users };
    } catch (err) {
        return mapSqlError(err);
    }
}

/**
 * Get detailed permissions for a specific user
 * @param userName Name of the user
 * @param objectType Optional filter by object type (TABLE, VIEW, PROCEDURE, FUNCTION, SCHEMA)
 */
export async function getUserPermissions(
    userName: string,
    objectType?: string
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        let query = `
            SELECT
                dp.type AS ObjectType,
                dp.name AS ObjectName,
                SCHEMA_NAME(dp.schema_id) AS SchemaName,
                permission_name AS PermissionName,
                state_desc AS State,
                is_grant_option AS GrantOption,
                c.name AS ColumnName
            FROM sys.database_permissions p
            INNER JOIN sys.database_principals u ON p.grantee_principal_id = u.principal_id
            INNER JOIN sys.database_principals dp ON p.major_id = dp.principal_id
            LEFT JOIN sys.columns c ON p.major_id = c.object_id AND p.minor_id = c.column_id
            WHERE u.name = @user
        `;

        const request = pool.request().input('user', userName);

        if (objectType) {
            const typeFilter =
                objectType.toUpperCase() === 'TABLE'
                    ? "dp.type = 'U'"
                    : objectType.toUpperCase() === 'VIEW'
                      ? "dp.type = 'V'"
                      : objectType.toUpperCase() === 'PROCEDURE'
                        ? "dp.type = 'P'"
                        : objectType.toUpperCase() === 'FUNCTION'
                          ? "dp.type IN ('FN', 'IF', 'TF', 'FS', 'FT')"
                          : objectType.toUpperCase() === 'SCHEMA'
                            ? "dp.type = 'SC'"
                            : "1=1";
            query += ` AND ${typeFilter}`;
        }

        query += ' ORDER BY ObjectType, SchemaName, ObjectName, PermissionName';

        const result = await request.query<{
            ObjectType: string;
            ObjectName: string;
            SchemaName: string;
            PermissionName: string;
            State: string;
            GrantOption: boolean;
            ColumnName: string | null;
        }>(query);

        if (result.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'USER_NOT_FOUND',
                    message: `User "${userName}" not found or has no explicit permissions.`,
                    suggestion:
                        'Use the "list_users" tool to see available users. Some users may inherit permissions through roles.',
                },
            };
        }

        const permissions: UserPermission[] = result.recordset.map((row) => ({
            objectType: row.ObjectType,
            objectName: row.ObjectName,
            schema: row.SchemaName,
            permissionName: row.PermissionName,
            state: row.State,
            grantOption: row.GrantOption,
            columnName: row.ColumnName,
        }));

        return { success: true, data: permissions };
    } catch (err) {
        return mapSqlError(err);
    }
}