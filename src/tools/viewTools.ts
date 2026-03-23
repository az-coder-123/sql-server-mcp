import { getPool } from '../config/database';
import { ReferencedTable, ToolResult, ViewDefinition } from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * Get the definition of a view along with referenced tables
 * @param viewName Name of the view
 * @param schema Schema name (default: dbo)
 */
export async function getViewDefinition(
    viewName: string,
    schema?: string
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        // Get view definition
        const defResult = await pool
            .request()
            .input('schema', schemaName)
            .input('view', viewName)
            .query<{ Definition: string }>(`
            SELECT
                OBJECT_DEFINITION(OBJECT_ID(@schema + '.' + @view)) AS Definition
        `);

        if (defResult.recordset.length === 0 || !defResult.recordset[0].Definition) {
            return {
                success: false,
                error: {
                    errorCode: 'VIEW_NOT_FOUND',
                    message: `View "${schemaName}.${viewName}" not found or definition not accessible.`,
                    suggestion: 'Use the "list_tables" tool to see available views.',
                },
            };
        }

        // Get referenced tables
        const refResult = await pool
            .request()
            .input('schema', schemaName)
            .input('view', viewName)
            .query<{
                ReferencedSchema: string;
                ReferencedTable: string;
            }>(`
            SELECT DISTINCT
                SCHEMA_NAME(referenced.schema_id) AS ReferencedSchema,
                OBJECT_NAME(referenced.object_id) AS ReferencedTable
            FROM sys.sql_expression_dependencies AS sed
            INNER JOIN sys.objects AS referenced
                ON sed.referenced_id = referenced.object_id
            WHERE sed.referencing_id = OBJECT_ID(@schema + '.' + @view)
                AND referenced.type = 'U'
            ORDER BY ReferencedSchema, ReferencedTable
        `);

        const referencedTables: ReferencedTable[] = refResult.recordset.map(
            (row) => ({
                schema: row.ReferencedSchema,
                name: row.ReferencedTable,
            })
        );

        const data: ViewDefinition = {
            schema: schemaName,
            name: viewName,
            definition: defResult.recordset[0].Definition,
            referencedTables: referencedTables,
        };

        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}