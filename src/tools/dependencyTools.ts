import { getPool } from '../config/database';
import { DependencyReference, TableDependency, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * Get full dependency map for a table
 * @param tableName Name of the table
 * @param schema Schema name (default: dbo)
 */
export async function getTableDependencies(
    tableName: string,
    schema?: string
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        // Verify table exists
        const verifyResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{ Exists: number }>(`
            SELECT 1 AS [Exists]
            FROM sys.tables t
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema AND t.name = @table
        `);

        if (verifyResult.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'TABLE_NOT_FOUND',
                    message: `Table "${schemaName}.${tableName}" not found.`,
                    suggestion: 'Use the "list_tables" tool to see available tables.',
                },
            };
        }

        // Get what this table depends on (foreign keys referencing other tables)
        const dependsOnResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{
                ReferencedSchema: string;
                ReferencedTable: string;
                ReferenceType: string;
            }>(`
            SELECT DISTINCT
                SCHEMA_NAME(referenced.object_id) AS ReferencedSchema,
                OBJECT_NAME(referenced.object_id) AS ReferencedTable,
                'FOREIGN KEY' AS ReferenceType
            FROM sys.foreign_keys fk
            INNER JOIN sys.tables referenced ON fk.referenced_object_id = referenced.object_id
            INNER JOIN sys.tables parent ON fk.parent_object_id = parent.object_id
            INNER JOIN sys.schemas s ON parent.schema_id = s.schema_id
            WHERE s.name = @schema AND parent.name = @table
            ORDER BY ReferencedSchema, ReferencedTable
        `);

        const dependsOn: DependencyReference[] = dependsOnResult.recordset.map(
            (row) => ({
                schema: row.ReferencedSchema,
                name: row.ReferencedTable,
                type: row.ReferenceType,
            })
        );

        // Get what depends on this table (foreign keys referencing this table)
        const dependedByResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{
                ParentSchema: string;
                ParentTable: string;
                ReferenceType: string;
            }>(`
            SELECT DISTINCT
                SCHEMA_NAME(parent.object_id) AS ParentSchema,
                OBJECT_NAME(parent.object_id) AS ParentTable,
                'FOREIGN KEY' AS ReferenceType
            FROM sys.foreign_keys fk
            INNER JOIN sys.tables parent ON fk.parent_object_id = parent.object_id
            INNER JOIN sys.tables referenced ON fk.referenced_object_id = referenced.object_id
            INNER JOIN sys.schemas s ON referenced.schema_id = s.schema_id
            WHERE s.name = @schema AND referenced.name = @table
            ORDER BY ParentSchema, ParentTable
        `);

        const dependedBy: DependencyReference[] = dependedByResult.recordset.map(
            (row) => ({
                schema: row.ParentSchema,
                name: row.ParentTable,
                type: row.ReferenceType,
            })
        );

        // Get views that reference this table
        const viewsResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{ ViewName: string }>(`
            SELECT DISTINCT
                SCHEMA_NAME(referencing.object_id) + '.' + OBJECT_NAME(referencing.object_id) AS ViewName
            FROM sys.sql_expression_dependencies sed
            INNER JOIN sys.objects referencing ON sed.referencing_id = referencing.object_id
            INNER JOIN sys.objects referenced ON sed.referenced_id = referenced.object_id
            INNER JOIN sys.schemas s ON referenced.schema_id = s.schema_id
            WHERE s.name = @schema
                AND referenced.name = @table
                AND referencing.type = 'V'
            ORDER BY ViewName
        `);

        const referencedByViews = viewsResult.recordset.map((row) => row.ViewName);

        // Get stored procedures/functions that reference this table
        const procsResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{ ProcedureName: string }>(`
            SELECT DISTINCT
                SCHEMA_NAME(referencing.object_id) + '.' + OBJECT_NAME(referencing.object_id) AS ProcedureName
            FROM sys.sql_expression_dependencies sed
            INNER JOIN sys.objects referencing ON sed.referencing_id = referencing.object_id
            INNER JOIN sys.objects referenced ON sed.referenced_id = referenced.object_id
            INNER JOIN sys.schemas s ON referenced.schema_id = s.schema_id
            WHERE s.name = @schema
                AND referenced.name = @table
                AND referencing.type IN ('P', 'FN', 'IF', 'TF', 'FS', 'FT')
            ORDER BY ProcedureName
        `);

        const referencedByProcedures = procsResult.recordset.map(
            (row) => row.ProcedureName
        );

        // Check for circular dependencies
        const circularDeps: DependencyReference[] = [];
        for (const dep of dependsOn) {
            if (dependedBy.some((db) => db.name === dep.name)) {
                circularDeps.push(dep);
            }
        }

        const data: TableDependency = {
            schema: schemaName,
            tableName: tableName,
            dependsOn: dependsOn,
            dependedBy: dependedBy,
            referencedByViews: referencedByViews,
            referencedByProcedures: referencedByProcedures,
        };

        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}