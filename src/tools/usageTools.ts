import { getPool } from '../config/database';
import { ColumnUsage, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { toolError } from '../utils/toolResult';

const COLUMN_FILTER = `
    INNER JOIN sys.tables t ON c.object_id = t.object_id
    INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
    WHERE s.name = @schema AND t.name = @table AND c.name = @column`;

const VERIFY_SQL = `
    SELECT 1 AS [Exists]
    FROM sys.columns c${COLUMN_FILTER}`;

/**
 * Modules of the given types that reference the column. SQL Server records the column
 * (referenced_minor_id) only for schema-bound modules; for the others the module
 * references the table and its definition must contain the column name.
 */
function referencingModulesSql(alias: string, types: string): string {
    return `
    SELECT DISTINCT
        SCHEMA_NAME(referencing.schema_id) + '.' + referencing.name AS ${alias}
    FROM sys.sql_expression_dependencies sed
    INNER JOIN sys.objects referencing ON sed.referencing_id = referencing.object_id
    INNER JOIN sys.columns c ON sed.referenced_id = c.object_id${COLUMN_FILTER}
        AND referencing.type IN (${types})
        AND (sed.referenced_minor_id = c.column_id
            OR (sed.referenced_minor_id = 0 AND CHARINDEX(@column, OBJECT_DEFINITION(referencing.object_id)) > 0))
    ORDER BY ${alias}`;
}

const VIEWS_SQL = referencingModulesSql('ViewName', `'V'`);
const PROCEDURES_SQL = referencingModulesSql('ProcedureName', `'P', 'FN', 'IF', 'TF', 'FS', 'FT'`);

const FOREIGN_KEYS_SQL = `
    SELECT DISTINCT fk.name AS ForeignKeyName
    FROM sys.foreign_keys fk
    INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
    INNER JOIN sys.columns c ON fkc.parent_object_id = c.object_id AND fkc.parent_column_id = c.column_id${COLUMN_FILTER}
    ORDER BY ForeignKeyName`;

const INDEX_SQL = `
    SELECT TOP 1 1 AS InIndex
    FROM sys.index_columns ic
    INNER JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id${COLUMN_FILTER}`;

/**
 * Get detailed usage information for a specific column
 * @param tableName Name of the table
 * @param columnName Name of the column
 * @param schema Schema name (default: dbo)
 */
export async function getColumnUsage(tableName: string, columnName: string, schema?: string): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();
        const run = <T>(sql: string) =>
            pool.request().input('schema', schemaName).input('table', tableName).input('column', columnName).query<T>(sql);

        if ((await run<{ Exists: number }>(VERIFY_SQL)).recordset.length === 0) {
            return toolError(
                'COLUMN_NOT_FOUND',
                `Column "${schemaName}.${tableName}.${columnName}" not found.`,
                'Use the "describe_table" tool to see available columns.'
            );
        }
        const views = await run<{ ViewName: string }>(VIEWS_SQL);
        const procedures = await run<{ ProcedureName: string }>(PROCEDURES_SQL);
        const foreignKeys = await run<{ ForeignKeyName: string }>(FOREIGN_KEYS_SQL);
        const index = await run<{ InIndex: number }>(INDEX_SQL);

        const data: ColumnUsage = {
            schema: schemaName,
            tableName,
            columnName,
            referencedInViews: views.recordset.map((r) => r.ViewName),
            referencedInProcedures: procedures.recordset.map((r) => r.ProcedureName),
            foreignKeyRelationships: foreignKeys.recordset.map((r) => r.ForeignKeyName),
            inIndexes: index.recordset.length > 0,
        };
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}
