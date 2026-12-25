import { getPool } from '../config/database';
import { DatabaseUser, ToolResult, UserPermission } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { toolError } from '../utils/toolResult';

const USERS_SQL = `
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
    ORDER BY dp.name`;

const ROLE_MEMBERSHIPS_SQL = `
    SELECT member.name AS UserName, role.name AS RoleName
    FROM sys.database_role_members rm
    INNER JOIN sys.database_principals role ON rm.role_principal_id = role.principal_id
    INNER JOIN sys.database_principals member ON rm.member_principal_id = member.principal_id
    ORDER BY member.name, role.name`;

/** List database users and roles (fixed roles excluded) with their role memberships. */
export async function listUsers(): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const users = await pool.request().query<{
            UserName: string;
            UserType: string;
            DefaultSchema: string;
            AuthenticationType: string;
            LoginName: string | null;
        }>(USERS_SQL);
        const memberships = await pool.request().query<{ UserName: string; RoleName: string }>(ROLE_MEMBERSHIPS_SQL);

        const rolesOf = new Map<string, string[]>();
        for (const { UserName, RoleName } of memberships.recordset) {
            rolesOf.set(UserName, [...(rolesOf.get(UserName) ?? []), RoleName]);
        }
        const data: DatabaseUser[] = users.recordset.map((row) => ({
            name: row.UserName,
            type: row.UserType,
            defaultSchema: row.DefaultSchema,
            authenticationType: row.AuthenticationType,
            loginName: row.LoginName,
            roles: rolesOf.get(row.UserName) ?? [],
        }));
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}

/** sys.database_permissions class 1 is an object or column, 3 a schema, 0 the database. */
const PERMISSIONS_SQL = `
    SELECT
        CASE p.class WHEN 1 THEN o.type_desc WHEN 3 THEN 'SCHEMA' ELSE p.class_desc END AS ObjectType,
        CASE p.class WHEN 1 THEN o.name WHEN 3 THEN SCHEMA_NAME(p.major_id) WHEN 0 THEN DB_NAME() END AS ObjectName,
        CASE p.class WHEN 1 THEN SCHEMA_NAME(o.schema_id) WHEN 3 THEN SCHEMA_NAME(p.major_id) END AS SchemaName,
        p.permission_name AS PermissionName,
        p.state_desc AS State,
        CAST(CASE WHEN p.state = 'W' THEN 1 ELSE 0 END AS BIT) AS GrantOption,
        c.name AS ColumnName
    FROM sys.database_permissions p
    INNER JOIN sys.database_principals u ON p.grantee_principal_id = u.principal_id
    LEFT JOIN sys.objects o ON p.class = 1 AND p.major_id = o.object_id
    LEFT JOIN sys.columns c ON p.class = 1 AND p.major_id = c.object_id AND p.minor_id = c.column_id
    WHERE u.name = @user`;

const OBJECT_TYPE_FILTERS: Record<string, string> = {
    TABLE: "o.type = 'U'",
    VIEW: "o.type = 'V'",
    PROCEDURE: "o.type IN ('P', 'PC')",
    FUNCTION: "o.type IN ('FN', 'IF', 'TF', 'FS', 'FT')",
    SCHEMA: 'p.class = 3',
};

/**
 * Get the explicit permissions granted or denied to a user (not those inherited from roles).
 * @param userName Name of the user
 * @param objectType Optional filter: TABLE, VIEW, PROCEDURE, FUNCTION or SCHEMA (other values: no filter)
 */
export async function getUserPermissions(userName: string, objectType?: string): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const filter = objectType ? OBJECT_TYPE_FILTERS[objectType.toUpperCase()] : undefined;
        const sql = `${PERMISSIONS_SQL}${filter ? ` AND ${filter}` : ''}\n    ORDER BY ObjectType, SchemaName, ObjectName, PermissionName`;
        const result = await pool.request().input('user', userName).query<{
            ObjectType: string;
            ObjectName: string;
            SchemaName: string;
            PermissionName: string;
            State: string;
            GrantOption: boolean;
            ColumnName: string | null;
        }>(sql);

        if (result.recordset.length === 0) {
            return toolError(
                'USER_NOT_FOUND',
                `User "${userName}" not found or has no explicit permissions.`,
                'Use the "list_users" tool to see available users. Some users may inherit permissions through roles.'
            );
        }
        const permissions: UserPermission[] = result.recordset.map((row) => ({
            objectType: row.ObjectType,
            objectName: row.ObjectName,
            schema: row.SchemaName,
            permissionName: row.PermissionName,
            state: row.State,
            grantOption: Boolean(row.GrantOption),
            columnName: row.ColumnName,
        }));
        return { success: true, data: permissions };
    } catch (err) {
        return mapSqlError(err);
    }
}
