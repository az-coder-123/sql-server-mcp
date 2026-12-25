import { getPool } from '../config/database';
import { TableConstraint, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { toolError } from '../utils/toolResult';

interface ConstraintRow {
    SchemaName: string;
    TableName: string;
    ConstraintName: string;
    ConstraintType: string;
    ColumnName: string | null;
    Definition: string | null;
}

/**
 * One row per constraint column. Key columns come from the backing index, foreign key
 * columns from sys.foreign_key_columns; check and default constraints carry their
 * definition and their column (none for a table-level check).
 */
const constraintsSql = (tableFilter: string) => `
    WITH ConstraintColumns AS (
        SELECT kc.object_id AS ConstraintId, ic.column_id AS ColumnId, CAST(ic.key_ordinal AS INT) AS Ordinal,
            CAST(NULL AS NVARCHAR(MAX)) AS Definition
        FROM sys.key_constraints kc
        INNER JOIN sys.index_columns ic ON ic.object_id = kc.parent_object_id AND ic.index_id = kc.unique_index_id
        UNION ALL
        SELECT fkc.constraint_object_id, fkc.parent_column_id, fkc.constraint_column_id, NULL
        FROM sys.foreign_key_columns fkc
        UNION ALL
        SELECT object_id, parent_column_id, 1, definition FROM sys.check_constraints
        UNION ALL
        SELECT object_id, parent_column_id, 1, definition FROM sys.default_constraints
    )
    SELECT
        s.name AS SchemaName,
        t.name AS TableName,
        con.name AS ConstraintName,
        con.type_desc AS ConstraintType,
        COL_NAME(t.object_id, cc.ColumnId) AS ColumnName,
        cc.Definition AS Definition
    FROM sys.objects con
    INNER JOIN sys.tables t ON con.parent_object_id = t.object_id
    INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
    LEFT JOIN ConstraintColumns cc ON cc.ConstraintId = con.object_id
    WHERE s.name = @schema${tableFilter}
        AND con.type IN ('PK', 'UQ', 'F', 'C', 'D')
    ORDER BY t.name, con.type_desc, con.name, cc.Ordinal`;

/** Collapses the per-column rows into one entry per constraint. */
function groupConstraints(rows: ConstraintRow[]): TableConstraint[] {
    const byKey = new Map<string, TableConstraint>();
    for (const row of rows) {
        const key = `${row.SchemaName}.${row.TableName}.${row.ConstraintName}`;
        let constraint = byKey.get(key);
        if (!constraint) {
            constraint = {
                schema: row.SchemaName,
                tableName: row.TableName,
                constraintName: row.ConstraintName,
                constraintType: row.ConstraintType,
                columns: [],
                definition: row.Definition,
            };
            byKey.set(key, constraint);
        }
        if (row.ColumnName) {
            constraint.columns.push(row.ColumnName);
        }
    }
    return [...byKey.values()];
}

/**
 * List all constraints for a specific table or all tables
 * @param tableName Optional table name to filter constraints
 * @param schema Schema name (default: dbo)
 */
export async function listConstraints(tableName?: string, schema?: string): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();
        const request = pool.request().input('schema', schemaName);
        if (tableName) {
            request.input('table', tableName);
        }
        const result = await request.query<ConstraintRow>(constraintsSql(tableName ? ' AND t.name = @table' : ''));

        if (result.recordset.length === 0 && tableName) {
            return toolError(
                'TABLE_NOT_FOUND',
                `Table "${schemaName}.${tableName}" not found or has no constraints.`,
                'Use the "list_tables" tool to see available tables.'
            );
        }
        return { success: true, data: groupConstraints(result.recordset) };
    } catch (err) {
        return mapSqlError(err);
    }
}
