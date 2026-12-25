import { getPool } from '../config/database';
import { TableDependency, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { toolError } from '../utils/toolResult';

const VERIFY_SQL = `
    SELECT 1 AS [Exists]
    FROM sys.tables t
    INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
    WHERE s.name = @schema AND t.name = @table`;

/** Tables this table references through its foreign keys. */
const DEPENDS_ON_SQL = `
    SELECT DISTINCT
        SCHEMA_NAME(referenced.schema_id) AS ReferencedSchema,
        referenced.name AS ReferencedTable,
        'FOREIGN KEY' AS ReferenceType
    FROM sys.foreign_keys fk
    INNER JOIN sys.tables referenced ON fk.referenced_object_id = referenced.object_id
    INNER JOIN sys.tables parent ON fk.parent_object_id = parent.object_id
    INNER JOIN sys.schemas s ON parent.schema_id = s.schema_id
    WHERE s.name = @schema AND parent.name = @table
    ORDER BY ReferencedSchema, ReferencedTable`;

/** Tables whose foreign keys reference this table. */
const DEPENDED_BY_SQL = `
    SELECT DISTINCT
        SCHEMA_NAME(parent.schema_id) AS ParentSchema,
        parent.name AS ParentTable,
        'FOREIGN KEY' AS ReferenceType
    FROM sys.foreign_keys fk
    INNER JOIN sys.tables parent ON fk.parent_object_id = parent.object_id
    INNER JOIN sys.tables referenced ON fk.referenced_object_id = referenced.object_id
    INNER JOIN sys.schemas s ON referenced.schema_id = s.schema_id
    WHERE s.name = @schema AND referenced.name = @table
    ORDER BY ParentSchema, ParentTable`;

/** Modules of the given object types whose definition references this table. */
function referencingModulesSql(alias: string, types: string): string {
    return `
    SELECT DISTINCT
        SCHEMA_NAME(referencing.schema_id) + '.' + referencing.name AS ${alias}
    FROM sys.sql_expression_dependencies sed
    INNER JOIN sys.objects referencing ON sed.referencing_id = referencing.object_id
    INNER JOIN sys.objects referenced ON sed.referenced_id = referenced.object_id
    INNER JOIN sys.schemas s ON referenced.schema_id = s.schema_id
    WHERE s.name = @schema
        AND referenced.name = @table
        AND referencing.type IN (${types})
    ORDER BY ${alias}`;
}

const VIEWS_SQL = referencingModulesSql('ViewName', `'V'`);
const PROCEDURES_SQL = referencingModulesSql('ProcedureName', `'P', 'FN', 'IF', 'TF', 'FS', 'FT'`);

/**
 * Get full dependency map for a table
 * @param tableName Name of the table
 * @param schema Schema name (default: dbo)
 */
export async function getTableDependencies(tableName: string, schema?: string): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();
        const run = <T>(sql: string) => pool.request().input('schema', schemaName).input('table', tableName).query<T>(sql);

        if ((await run<{ Exists: number }>(VERIFY_SQL)).recordset.length === 0) {
            return toolError('TABLE_NOT_FOUND', `Table "${schemaName}.${tableName}" not found.`, 'Use the "list_tables" tool to see available tables.');
        }
        const dependsOn = await run<{ ReferencedSchema: string; ReferencedTable: string; ReferenceType: string }>(DEPENDS_ON_SQL);
        const dependedBy = await run<{ ParentSchema: string; ParentTable: string; ReferenceType: string }>(DEPENDED_BY_SQL);
        const views = await run<{ ViewName: string }>(VIEWS_SQL);
        const procedures = await run<{ ProcedureName: string }>(PROCEDURES_SQL);

        const data: TableDependency = {
            schema: schemaName,
            tableName,
            dependsOn: dependsOn.recordset.map((r) => ({ schema: r.ReferencedSchema, name: r.ReferencedTable, type: r.ReferenceType })),
            dependedBy: dependedBy.recordset.map((r) => ({ schema: r.ParentSchema, name: r.ParentTable, type: r.ReferenceType })),
            referencedByViews: views.recordset.map((r) => r.ViewName),
            referencedByProcedures: procedures.recordset.map((r) => r.ProcedureName),
        };
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}
