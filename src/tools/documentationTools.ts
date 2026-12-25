import { getPool } from '../config/database';
import { SchemaDocumentation, TableDocumentation, ToolResult, ViewDocumentation } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { documentTable } from './tableDocumentation';

type Pool = Awaited<ReturnType<typeof getPool>>;

async function documentViews(pool: Pool, schemaName: string): Promise<ViewDocumentation[]> {
    const viewsResult = await pool.request().input('schema', schemaName).query<{ viewName: string; definition: string }>(`
        SELECT v.name AS viewName, m.definition
        FROM sys.views v
        INNER JOIN sys.sql_modules m ON v.object_id = m.object_id
        INNER JOIN sys.schemas s ON v.schema_id = s.schema_id
        WHERE s.name = @schema
        ORDER BY v.name
    `);

    const views: ViewDocumentation[] = [];
    for (const { viewName, definition } of viewsResult.recordset) {
        const refsResult = await pool.request().input('schema', schemaName).input('view', viewName).query<{ refTable: string }>(`
            SELECT DISTINCT OBJECT_SCHEMA_NAME(referenced_id) + '.' + OBJECT_NAME(referenced_id) AS refTable
            FROM sys.sql_expression_dependencies
            WHERE referencing_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@view))
            AND referenced_class = 1
            ORDER BY refTable
        `);
        views.push({
            schema: schemaName,
            viewName,
            description: `View ${schemaName}.${viewName}`,
            definition,
            referencedTables: refsResult.recordset.map((r) => r.refTable),
        });
    }
    return views;
}

async function documentSchema(pool: Pool, schemaName: string, includeViews: boolean): Promise<SchemaDocumentation> {
    const tablesResult = await pool.request().input('schema', schemaName).query<{ tableName: string }>(`
        SELECT t.name AS tableName
        FROM sys.tables t
        INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
        WHERE s.name = @schema
        ORDER BY t.name
    `);
    const tables: TableDocumentation[] = [];
    for (const { tableName } of tablesResult.recordset) {
        tables.push(await documentTable(pool, schemaName, tableName));
    }
    return {
        schemaName,
        description: `Schema ${schemaName}`,
        tables,
        views: includeViews ? await documentViews(pool, schemaName) : [],
        createdAt: new Date(),
    };
}

/**
 * Generate schema documentation: tables (columns, keys, indexes, constraints) and views.
 * @param schema Schema name to document (default: every user schema, returned as an array)
 * @param includeViews Include views in documentation (default: true)
 */
export async function generateSchemaDocumentation(schema?: string, includeViews: boolean = true): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const request = pool.request();
        if (schema) {
            request.input('schema', schema);
        }
        // schema_id 1-4 are dbo, guest, INFORMATION_SCHEMA and sys; 16384+ are fixed database roles.
        const schemaResult = await request.query<{ name: string }>(`
            SELECT name
            FROM sys.schemas
            WHERE ${schema ? 'name = @schema' : 'schema_id NOT IN (2, 3, 4) AND schema_id < 16384'}
            ORDER BY name
        `);

        if (schema && schemaResult.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'SCHEMA_NOT_FOUND',
                    message: `Schema "${schema}" not found.`,
                    suggestion: 'Use the "list_schemas" tool to see available schemas.',
                },
            };
        }

        const documentations: SchemaDocumentation[] = [];
        for (const { name } of schemaResult.recordset) {
            documentations.push(await documentSchema(pool, name, includeViews));
        }
        return { success: true, data: schema ? documentations[0] : documentations };
    } catch (err) {
        return mapSqlError(err);
    }
}
