import { getPool } from '../config/database';
import { ServerInfo, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * Get SQL Server information including version, edition, and status
 */
export async function getServerInfo(): Promise<ToolResult> {
    try {
        const pool = await getPool();

        const result = await pool.request().query<{
            Version: string;
            Edition: string;
            ServerName: string;
            CurrentDatabase: string;
            UptimeSeconds: number | null;
            Collation: string;
        }>(`
            SELECT
                CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(100)) AS Version,
                CAST(SERVERPROPERTY('Edition') AS NVARCHAR(100)) AS Edition,
                CAST(SERVERPROPERTY('ServerName') AS NVARCHAR(100)) AS ServerName,
                DB_NAME() AS CurrentDatabase,
                DATEDIFF(SECOND, sqlserver_start_time(), GETDATE()) AS UptimeSeconds,
                CAST(DATABASEPROPERTYEX(DB_NAME(), 'Collation') AS NVARCHAR(100)) AS Collation
        `);

        const row = result.recordset[0];
        const data: ServerInfo = {
            version: row.Version,
            edition: row.Edition,
            serverName: row.ServerName,
            currentDatabase: row.CurrentDatabase,
            uptime: row.UptimeSeconds,
            collation: row.Collation,
        };

        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}