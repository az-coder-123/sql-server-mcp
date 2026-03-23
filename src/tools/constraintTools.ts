import { getPool } from '../config/database';
import { TableConstraint, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * List all constraints for a specific table or all tables
 * @param tableName Optional table name to filter constraints
 * @param schema Schema name (default: dbo)
 */
export async function listConstraints(
    tableName?: string,
    schema?: string
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        let query = '';
        const request = pool.request().input('schema', schemaName);

        if (tableName) {
            request.input('table', tableName);
            query = `
                SELECT
                    SCHEMA_NAME(t.schema_id) AS SchemaName,
                    t.name AS TableName,
                    con.name AS ConstraintName,
                    con.type_desc AS ConstraintType,
                    COL_NAME(con.constraint_object_id, con.constraint_column_id) AS ColumnName,
                    con.definition AS Definition
                FROM sys.objects con
                INNER JOIN sys.tables t ON con.parent_object_id = t.object_id
                INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
                WHERE s.name = @schema AND t.name = @table
                    AND con.type IN ('PK', 'UQ', 'FK', 'C', 'D')
                ORDER BY con.type_desc, con.name
            `;
        } else {
            query = `
                SELECT
                    SCHEMA_NAME(t.schema_id) AS SchemaName,
                    t.name AS TableName,
                    con.name AS ConstraintName,
                    con.type_desc AS ConstraintType,
                    COL_NAME(con.constraint_object_id, con.constraint_column_id) AS ColumnName,
                    con.definition AS Definition
                FROM sys.objects con
                INNER JOIN sys.tables t ON con.parent_object_id = t.object_id
                INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
                WHERE s.name = @schema
                    AND con.type IN ('PK', 'UQ', 'FK', 'C', 'D')
                ORDER BY SchemaName, TableName, con.type_desc, con.name
            `;
        }

        const result = await request.query<{
            SchemaName: string;
            TableName: string;
            ConstraintName: string;
            ConstraintType: string;
            ColumnName: string;
            Definition: string | null;
        }>(query);

        if (result.recordset.length === 0) {
            if (tableName) {
                return {
                    success: false,
                    error: {
                        errorCode: 'TABLE_NOT_FOUND',
                        message: `Table "${schemaName}.${tableName}" not found or has no constraints.`,
                        suggestion: 'Use the "list_tables" tool to see available tables.',
                    },
                };
            }
            return { success: true, data: [] };
        }

        // Group columns by constraint
        const constraintMap = new Map<string, TableConstraint>();

        for (const row of result.recordset) {
            const key = `${row.SchemaName}.${row.TableName}.${row.ConstraintName}`;

            if (!constraintMap.has(key)) {
                constraintMap.set(key, {
                    schema: row.SchemaName,
                    tableName: row.TableName,
                    constraintName: row.ConstraintName,
                    constraintType: row.ConstraintType,
                    columns: [],
                    definition: row.Definition,
                });
            }

            const constraint = constraintMap.get(key)!;
            constraint.columns.push(row.ColumnName);
        }

        const data = Array.from(constraintMap.values());
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}