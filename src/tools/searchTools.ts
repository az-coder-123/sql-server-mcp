import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';

export async function searchTables(keyword: string): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const searchPattern = `%${keyword}%`;

        const result = await pool.request()
            .input('pattern', searchPattern)
            .query<{
                TABLE_SCHEMA: string;
                TABLE_NAME: string;
                TABLE_TYPE: string;
                MATCH_SOURCE: string;
            }>(`
            SELECT DISTINCT
                t.TABLE_SCHEMA,
                t.TABLE_NAME,
                t.TABLE_TYPE,
                'TABLE_NAME' AS MATCH_SOURCE
            FROM INFORMATION_SCHEMA.TABLES t
            WHERE t.TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA')
                AND t.TABLE_NAME LIKE @pattern

            UNION

            SELECT DISTINCT
                c.TABLE_SCHEMA,
                c.TABLE_NAME,
                t2.TABLE_TYPE,
                'COLUMN_NAME: ' + c.COLUMN_NAME AS MATCH_SOURCE
            FROM INFORMATION_SCHEMA.COLUMNS c
            JOIN INFORMATION_SCHEMA.TABLES t2
                ON c.TABLE_SCHEMA = t2.TABLE_SCHEMA AND c.TABLE_NAME = t2.TABLE_NAME
            WHERE c.TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA')
                AND c.COLUMN_NAME LIKE @pattern

            UNION

            SELECT DISTINCT
                SCHEMA_NAME(o.schema_id) AS TABLE_SCHEMA,
                o.name AS TABLE_NAME,
                CASE o.type WHEN 'U' THEN 'BASE TABLE' ELSE 'VIEW' END AS TABLE_TYPE,
                'DESCRIPTION: ' + CAST(ep.value AS NVARCHAR(500)) AS MATCH_SOURCE
            FROM sys.extended_properties ep
            JOIN sys.objects o ON ep.major_id = o.object_id
            WHERE ep.name = 'MS_Description'
                AND ep.minor_id = 0
                AND CAST(ep.value AS NVARCHAR(500)) LIKE @pattern

            ORDER BY TABLE_SCHEMA, TABLE_NAME
        `);

        const data = result.recordset.map(r => ({
            schema: r.TABLE_SCHEMA,
            name: r.TABLE_NAME,
            type: r.TABLE_TYPE,
            matchSource: r.MATCH_SOURCE,
        }));

        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}
