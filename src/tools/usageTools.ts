import { getPool } from '../config/database';
import { ColumnUsage, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * Get detailed usage information for a specific column
 * @param tableName Name of the table
 * @param columnName Name of the column
 * @param schema Schema name (default: dbo)
 */
export async function getColumnUsage(
    tableName: string,
    columnName: string,
    schema?: string
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        // Verify table and column exist
        const verifyResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .input('column', columnName)
            .query<{ Exists: number }>(`
            SELECT 1 AS [Exists]
            FROM sys.columns c
            INNER JOIN sys.tables t ON c.object_id = t.object_id
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema AND t.name = @table AND c.name = @column
        `);

        if (verifyResult.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'COLUMN_NOT_FOUND',
                    message: `Column "${schemaName}.${tableName}.${columnName}" not found.`,
                    suggestion: 'Use the "describe_table" tool to see available columns.',
                },
            };
        }

        // Get views that reference this column
        const viewsResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .input('column', columnName)
            .query<{ ViewName: string }>(`
            SELECT DISTINCT
                SCHEMA_NAME(sed.referencing_id) + '.' + OBJECT_NAME(sed.referencing_id) AS ViewName
            FROM sys.sql_expression_dependencies sed
            INNER JOIN sys.objects referencing ON sed.referencing_id = referencing.object_id
            INNER JOIN sys.columns c ON sed.referencing_id = c.object_id AND sed.referencing_minor_id = c.column_id
            INNER JOIN sys.tables t ON sed.referenced_id = t.object_id
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema AND t.name = @table
                AND c.name = @column
                AND referencing.type = 'V'
            ORDER BY ViewName
        `);

        const referencedInViews = viewsResult.recordset.map((row) => row.ViewName);

        // Get stored procedures/functions that reference this column
        const procsResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .input('column', columnName)
            .query<{ ProcedureName: string }>(`
            SELECT DISTINCT
                SCHEMA_NAME(sed.referencing_id) + '.' + OBJECT_NAME(sed.referencing_id) AS ProcedureName
            FROM sys.sql_expression_dependencies sed
            INNER JOIN sys.objects referencing ON sed.referencing_id = referencing.object_id
            INNER JOIN sys.columns c ON sed.referencing_id = c.object_id AND sed.referencing_minor_id = c.column_id
            INNER JOIN sys.tables t ON sed.referenced_id = t.object_id
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema AND t.name = @table
                AND c.name = @column
                AND referencing.type IN ('P', 'FN', 'IF', 'TF', 'FS', 'FT')
            ORDER BY ProcedureName
        `);

        const referencedInProcedures = procsResult.recordset.map(
            (row) => row.ProcedureName
        );

        // Get foreign key relationships for this column
        const fkResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .input('column', columnName)
            .query<{ ForeignKeyName: string }>(`
            SELECT DISTINCT
                fk.name AS ForeignKeyName
            FROM sys.foreign_keys fk
            INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
            INNER JOIN sys.columns c ON fkc.parent_object_id = c.object_id AND fkc.parent_column_id = c.column_id
            INNER JOIN sys.tables t ON fkc.parent_object_id = t.object_id
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema AND t.name = @table AND c.name = @column
            ORDER BY ForeignKeyName
        `);

        const foreignKeyRelationships = fkResult.recordset.map(
            (row) => row.ForeignKeyName
        );

        // Check if column is in any indexes
        const indexResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .input('column', columnName)
            .query<{ InIndex: boolean }>(`
            SELECT TOP 1 1 AS InIndex
            FROM sys.indexes i
            INNER JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
            INNER JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
            INNER JOIN sys.tables t ON ic.object_id = t.object_id
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema AND t.name = @table AND c.name = @column
        `);

        const inIndexes = indexResult.recordset.length > 0;

        const data: ColumnUsage = {
            schema: schemaName,
            tableName: tableName,
            columnName: columnName,
            referencedInViews: referencedInViews,
            referencedInProcedures: referencedInProcedures,
            foreignKeyRelationships: foreignKeyRelationships,
            inIndexes: inIndexes,
        };

        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}