import { getPool } from '../config/database';
import { SchemaInfo, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * List all schemas in the database
 */
export async function listSchemas(): Promise<ToolResult> {
    try {
        const pool = await getPool();

        const result = await pool.request().query<{
            SchemaName: string;
            Owner: string;
        }>(`
            SELECT
                s.name AS SchemaName,
                dp.name AS Owner
            FROM sys.schemas s
            LEFT JOIN sys.database_principals dp ON s.principal_id = dp.principal_id
            WHERE s.name NOT IN ('sys', 'INFORMATION_SCHEMA')
                AND s.schema_id < 16384
            ORDER BY s.name
        `);

        const schemas: SchemaInfo[] = [];

        for (const row of result.recordset) {
            // Count tables in this schema
            const tableCountResult = await pool
                .request()
                .input('schema', row.SchemaName)
                .query<{ TableCount: number }>(`
                SELECT COUNT(*) AS TableCount
                FROM sys.tables t
                INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
                WHERE s.name = @schema
            `);

            // Count views in this schema
            const viewCountResult = await pool
                .request()
                .input('schema', row.SchemaName)
                .query<{ ViewCount: number }>(`
                SELECT COUNT(*) AS ViewCount
                FROM sys.views v
                INNER JOIN sys.schemas s ON v.schema_id = s.schema_id
                WHERE s.name = @schema
            `);

            const tableCount = tableCountResult.recordset[0].TableCount;
            const viewCount = viewCountResult.recordset[0].ViewCount;
            const hasUserObjects = tableCount > 0 || viewCount > 0;

            schemas.push({
                name: row.SchemaName,
                owner: row.Owner,
                tableCount: tableCount,
                viewCount: viewCount,
                hasUserObjects: hasUserObjects,
            });
        }

        return { success: true, data: schemas };
    } catch (err) {
        return mapSqlError(err);
    }
}