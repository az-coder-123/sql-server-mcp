import { getPool } from '../config/database';
import { SchemaInfo, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';

const SCHEMAS_SQL = `
    SELECT
        s.name AS SchemaName,
        dp.name AS Owner,
        (SELECT COUNT(*) FROM sys.tables t WHERE t.schema_id = s.schema_id) AS TableCount,
        (SELECT COUNT(*) FROM sys.views v WHERE v.schema_id = s.schema_id) AS ViewCount
    FROM sys.schemas s
    LEFT JOIN sys.database_principals dp ON s.principal_id = dp.principal_id
    WHERE s.name NOT IN ('sys', 'INFORMATION_SCHEMA')
        AND s.schema_id < 16384
    ORDER BY s.name`;

/** List the user schemas with their owner and table/view counts (one query). */
export async function listSchemas(): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const result = await pool.request().query<{ SchemaName: string; Owner: string; TableCount: number; ViewCount: number }>(SCHEMAS_SQL);
        const schemas: SchemaInfo[] = result.recordset.map((row) => ({
            name: row.SchemaName,
            owner: row.Owner,
            tableCount: row.TableCount,
            viewCount: row.ViewCount,
            hasUserObjects: row.TableCount > 0 || row.ViewCount > 0,
        }));
        return { success: true, data: schemas };
    } catch (err) {
        return mapSqlError(err);
    }
}
