import { getCached, setCached } from '../cache/schemaCache';
import { getPool } from '../config/database';
import {
    ColumnInfo,
    DatabaseInfo,
    ForeignKeyRelationship,
    TableInfo,
    ToolResult,
} from '../types';
import { mapSqlError } from '../utils/errorMapper';

export async function listDatabases(): Promise<ToolResult> {
    try {
        const cacheKey = 'databases';
        const cached = getCached<DatabaseInfo[]>('databases', cacheKey);
        if (cached) return { success: true, data: cached };

        const pool = await getPool();
        const result = await pool.request().query<{ name: string }>(`
            SELECT name
            FROM sys.databases
            WHERE name NOT IN ('master', 'tempdb', 'model', 'msdb')
                AND state_desc = 'ONLINE'
                AND HAS_DBACCESS(name) = 1
            ORDER BY name
        `);

        const data: DatabaseInfo[] = result.recordset.map(r => ({ name: r.name }));
        setCached(data, 'databases', cacheKey);
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}

export async function listTables(schema?: string): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const cached = getCached<TableInfo[]>('tables', schemaName);
        if (cached) return { success: true, data: cached };

        const pool = await getPool();
        const result = await pool.request()
            .input('schema', schemaName)
            .query<{ TABLE_SCHEMA: string; TABLE_NAME: string; TABLE_TYPE: string }>(`
            SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE
            FROM INFORMATION_SCHEMA.TABLES
            WHERE TABLE_SCHEMA = @schema
                AND TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA')
            ORDER BY TABLE_TYPE, TABLE_NAME
        `);

        const data: TableInfo[] = result.recordset.map(r => ({
            schema: r.TABLE_SCHEMA,
            name: r.TABLE_NAME,
            type: r.TABLE_TYPE as TableInfo['type'],
        }));
        setCached(data, 'tables', schemaName);
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}

export async function describeTable(tableName: string, schema?: string): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const cached = getCached<ColumnInfo[]>('describe', schemaName, tableName);
        if (cached) return { success: true, data: cached };

        const pool = await getPool();

        // Get columns with primary key info
        const result = await pool.request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{
                COLUMN_NAME: string;
                DATA_TYPE: string;
                CHARACTER_MAXIMUM_LENGTH: number | null;
                IS_NULLABLE: string;
                COLUMN_DEFAULT: string | null;
                IS_PK: number;
                DESCRIPTION: string | null;
            }>(`
            SELECT
                c.COLUMN_NAME,
                c.DATA_TYPE,
                c.CHARACTER_MAXIMUM_LENGTH,
                c.IS_NULLABLE,
                c.COLUMN_DEFAULT,
                CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS IS_PK,
                ep.value AS DESCRIPTION
            FROM INFORMATION_SCHEMA.COLUMNS c
            LEFT JOIN (
                SELECT ku.TABLE_SCHEMA, ku.TABLE_NAME, ku.COLUMN_NAME
                FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
                JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE ku
                ON tc.CONSTRAINT_NAME = ku.CONSTRAINT_NAME
                AND tc.TABLE_SCHEMA = ku.TABLE_SCHEMA
                WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
            ) pk ON pk.TABLE_SCHEMA = c.TABLE_SCHEMA
                AND pk.TABLE_NAME = c.TABLE_NAME
                AND pk.COLUMN_NAME = c.COLUMN_NAME
            LEFT JOIN sys.extended_properties ep
                ON ep.major_id = OBJECT_ID(@schema + '.' + @table)
                AND ep.minor_id = c.ORDINAL_POSITION
                AND ep.name = 'MS_Description'
            WHERE c.TABLE_SCHEMA = @schema AND c.TABLE_NAME = @table
            ORDER BY c.ORDINAL_POSITION
        `);

        if (result.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'TABLE_NOT_FOUND',
                    message: `Table "${schemaName}.${tableName}" not found.`,
                    suggestion: 'Use the "list_tables" tool to see available tables.',
                },
            };
        }

        const data: ColumnInfo[] = result.recordset.map(r => ({
            name: r.COLUMN_NAME,
            dataType: r.DATA_TYPE,
            maxLength: r.CHARACTER_MAXIMUM_LENGTH,
            isNullable: r.IS_NULLABLE === 'YES',
            isPrimaryKey: r.IS_PK === 1,
            defaultValue: r.COLUMN_DEFAULT,
            description: r.DESCRIPTION ?? undefined,
        }));

        setCached(data, 'describe', schemaName, tableName);
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}

export async function getTableRelationships(tableName: string, schema?: string): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const cached = getCached<ForeignKeyRelationship[]>('relationships', schemaName, tableName);
        if (cached) return { success: true, data: cached };

        const pool = await getPool();
        const result = await pool.request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{
                CONSTRAINT_NAME: string;
                PARENT_SCHEMA: string;
                PARENT_TABLE: string;
                PARENT_COLUMN: string;
                REFERENCED_SCHEMA: string;
                REFERENCED_TABLE: string;
                REFERENCED_COLUMN: string;
            }>(`
            SELECT
                fk.name AS CONSTRAINT_NAME,
                SCHEMA_NAME(tp.schema_id) AS PARENT_SCHEMA,
                tp.name AS PARENT_TABLE,
                cp.name AS PARENT_COLUMN,
                SCHEMA_NAME(tr.schema_id) AS REFERENCED_SCHEMA,
                tr.name AS REFERENCED_TABLE,
                cr.name AS REFERENCED_COLUMN
            FROM sys.foreign_keys fk
            JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
            JOIN sys.tables tp ON fkc.parent_object_id = tp.object_id
            JOIN sys.columns cp ON fkc.parent_object_id = cp.object_id AND fkc.parent_column_id = cp.column_id
            JOIN sys.tables tr ON fkc.referenced_object_id = tr.object_id
            JOIN sys.columns cr ON fkc.referenced_object_id = cr.object_id AND fkc.referenced_column_id = cr.column_id
            WHERE (tp.name = @table AND SCHEMA_NAME(tp.schema_id) = @schema)
                OR (tr.name = @table AND SCHEMA_NAME(tr.schema_id) = @schema)
            ORDER BY fk.name
        `);

        const data: ForeignKeyRelationship[] = result.recordset.map(r => ({
            constraintName: r.CONSTRAINT_NAME,
            parentSchema: r.PARENT_SCHEMA,
            parentTable: r.PARENT_TABLE,
            parentColumn: r.PARENT_COLUMN,
            referencedSchema: r.REFERENCED_SCHEMA,
            referencedTable: r.REFERENCED_TABLE,
            referencedColumn: r.REFERENCED_COLUMN,
        }));

        setCached(data, 'relationships', schemaName, tableName);
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}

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
