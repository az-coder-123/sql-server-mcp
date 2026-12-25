import { getPool } from '../config/database';
import { APIDocumentation, APIEndpoint, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { ApiColumn, ApiProcedureParameter, procedureEndpoint, tableEndpoints } from './apiEndpoints';

export { jsonSchemaType } from './apiEndpoints';

type Pool = Awaited<ReturnType<typeof getPool>>;

async function listTableNames(pool: Pool, schema: string): Promise<string[]> {
    const result = await pool.request().input('schema', schema).query<{ tableName: string }>(`
        SELECT t.name AS tableName
        FROM sys.tables t
        INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
        WHERE s.name = @schema
        ORDER BY t.name
    `);
    return result.recordset.map((r) => r.tableName);
}

/** First primary key column, or "id" when the table has none. */
async function primaryKeyColumn(pool: Pool, schema: string, table: string): Promise<string> {
    const result = await pool.request().input('schema', schema).input('table', table).query<{ pkColumn: string }>(`
        SELECT c.name AS pkColumn
        FROM sys.indexes i
        INNER JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
        INNER JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
        WHERE i.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
        AND i.is_primary_key = 1
        ORDER BY ic.key_ordinal
    `);
    return result.recordset[0]?.pkColumn || 'id';
}

async function getTableColumns(pool: Pool, schema: string, table: string): Promise<ApiColumn[]> {
    const result = await pool.request().input('schema', schema).input('table', table).query<{
        columnName: string;
        dataType: string;
        isNullable: boolean;
        hasDefault: boolean;
        isGenerated: boolean;
    }>(`
        SELECT
            c.name AS columnName,
            UPPER(t.name) +
                CASE
                    WHEN t.name IN ('varchar', 'char', 'nvarchar', 'nchar') THEN '(' +
                        CASE WHEN c.max_length = -1 THEN 'MAX' WHEN t.name IN ('nvarchar', 'nchar') THEN CAST(c.max_length / 2 AS VARCHAR(10)) ELSE CAST(c.max_length AS VARCHAR(10)) END + ')'
                    WHEN t.name IN ('decimal', 'numeric') THEN '(' + CAST(c.precision AS VARCHAR(10)) + ',' + CAST(c.scale AS VARCHAR(10)) + ')'
                    ELSE ''
                END AS dataType,
            c.is_nullable AS isNullable,
            CAST(CASE WHEN c.default_object_id <> 0 THEN 1 ELSE 0 END AS BIT) AS hasDefault,
            CAST(CASE WHEN c.is_identity = 1 OR c.is_computed = 1 OR t.name = 'timestamp' THEN 1 ELSE 0 END AS BIT) AS isGenerated
        FROM sys.columns c
        INNER JOIN sys.types t ON c.user_type_id = t.user_type_id
        WHERE c.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
        ORDER BY c.column_id
    `);

    return result.recordset.map((r) => ({
        name: r.columnName,
        dataType: r.dataType,
        isNullable: Boolean(r.isNullable),
        hasDefault: Boolean(r.hasDefault),
        isGenerated: Boolean(r.isGenerated),
    }));
}

async function procedureEndpoints(pool: Pool, schema: string, baseUrl: string): Promise<APIEndpoint[]> {
    const procedures = await pool.request().input('schema', schema).query<{ procedureName: string }>(`
        SELECT p.name AS procedureName
        FROM sys.procedures p
        INNER JOIN sys.schemas s ON p.schema_id = s.schema_id
        WHERE s.name = @schema
        AND p.name NOT LIKE 'sp[_]%'
        ORDER BY p.name
    `);

    const endpoints: APIEndpoint[] = [];
    for (const { procedureName } of procedures.recordset) {
        const params = await pool.request().input('schema', schema).input('procedure', procedureName).query<ApiProcedureParameter>(`
            SELECT
                p.name AS paramName,
                UPPER(t.name) +
                    CASE
                        WHEN t.name IN ('varchar', 'char', 'nvarchar', 'nchar') THEN '(' +
                            CASE WHEN p.max_length = -1 THEN 'MAX' WHEN t.name IN ('nvarchar', 'nchar') THEN CAST(p.max_length / 2 AS VARCHAR(10)) ELSE CAST(p.max_length AS VARCHAR(10)) END + ')'
                        WHEN t.name IN ('decimal', 'numeric') THEN '(' + CAST(p.precision AS VARCHAR(10)) + ',' + CAST(p.scale AS VARCHAR(10)) + ')'
                        ELSE ''
                    END AS dataType,
                p.is_output AS isOutput,
                p.has_default_value AS hasDefault
            FROM sys.parameters p
            INNER JOIN sys.types t ON p.user_type_id = t.user_type_id
            WHERE p.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@procedure))
            ORDER BY p.parameter_id
        `);
        // mssql returns bit columns as booleans; coerce in case a driver returns 0/1.
        const rows = params.recordset.map((r) => ({
            paramName: r.paramName,
            dataType: r.dataType,
            isOutput: Boolean(r.isOutput),
            hasDefault: Boolean(r.hasDefault),
        }));
        endpoints.push(procedureEndpoint(procedureName, baseUrl, rows));
    }
    return endpoints;
}

/**
 * Generate REST API documentation from database schema: CRUD endpoints per table and one
 * POST endpoint per stored procedure. The endpoint shapes are built in apiEndpoints.ts.
 * @param schema Schema name to document (default: dbo)
 * @param baseUrl Base URL for API endpoints (default: /api/v1)
 * @param includeProcedures Include stored procedures as API endpoints (default: true)
 */
export async function generateApiDocumentation(
    schema: string = 'dbo',
    baseUrl: string = '/api/v1',
    includeProcedures: boolean = true
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();
        const endpoints: APIEndpoint[] = [];

        for (const tableName of await listTableNames(pool, schemaName)) {
            const pkColumn = await primaryKeyColumn(pool, schemaName, tableName);
            const columns = await getTableColumns(pool, schemaName, tableName);
            endpoints.push(...tableEndpoints(tableName, baseUrl, pkColumn, columns));
        }
        if (includeProcedures) {
            endpoints.push(...(await procedureEndpoints(pool, schemaName, baseUrl)));
        }

        const apiDocumentation: APIDocumentation = {
            title: `${schemaName} API Documentation`,
            description: `RESTful API documentation automatically generated from ${schemaName} database schema`,
            version: '1.0.0',
            baseUrl,
            endpoints,
            generatedAt: new Date(),
        };
        return { success: true, data: apiDocumentation };
    } catch (err) {
        return mapSqlError(err);
    }
}
