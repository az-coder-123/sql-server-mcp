import { getPool } from '../config/database';
import { ToolResult, ViewDefinition } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { objectIdSql } from '../utils/sqlQuote';
import { toolError } from '../utils/toolResult';

const VIEW = objectIdSql('view');

const DEFINITION_SQL = `SELECT OBJECT_DEFINITION(${VIEW}) AS Definition`;

const REFERENCED_TABLES_SQL = `
    SELECT DISTINCT
        SCHEMA_NAME(referenced.schema_id) AS ReferencedSchema,
        OBJECT_NAME(referenced.object_id) AS ReferencedTable
    FROM sys.sql_expression_dependencies AS sed
    INNER JOIN sys.objects AS referenced ON sed.referenced_id = referenced.object_id
    WHERE sed.referencing_id = ${VIEW}
        AND referenced.type = 'U'
    ORDER BY ReferencedSchema, ReferencedTable`;

/**
 * Get the definition of a view along with the tables it references.
 * @param viewName Name of the view
 * @param schema Schema name (default: dbo)
 */
export async function getViewDefinition(viewName: string, schema?: string): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();
        const request = () => pool.request().input('schema', schemaName).input('view', viewName);

        const definition = (await request().query<{ Definition: string | null }>(DEFINITION_SQL)).recordset[0]?.Definition;
        if (!definition) {
            return toolError(
                'VIEW_NOT_FOUND',
                `View "${schemaName}.${viewName}" not found or definition not accessible.`,
                'Use the "list_tables" tool to see available views.'
            );
        }

        const refs = await request().query<{ ReferencedSchema: string; ReferencedTable: string }>(REFERENCED_TABLES_SQL);
        const data: ViewDefinition = {
            schema: schemaName,
            name: viewName,
            definition,
            referencedTables: refs.recordset.map((row) => ({ schema: row.ReferencedSchema, name: row.ReferencedTable })),
        };
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}
