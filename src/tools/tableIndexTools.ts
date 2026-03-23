import { getPool } from '../config/database';
import { TableIndex, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * Get all indexes for a specific table
 * @param tableName Name of the table
 * @param schema Schema name (default: dbo)
 */
export async function getTableIndexes(
    tableName: string,
    schema?: string
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        const result = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{
                IndexName: string;
                IndexType: string;
                IsUnique: boolean;
                IsPrimaryKey: boolean;
                ColumnName: string;
                IsDescending: boolean;
                IsIncludedColumn: boolean;
                FilterDefinition: string | null;
            }>(`
            SELECT
                i.name AS IndexName,
                i.type_desc AS IndexType,
                i.is_unique AS IsUnique,
                i.is_primary_key AS IsPrimaryKey,
                c.name AS ColumnName,
                ic.is_descending_key AS IsDescending,
                ic.is_included_column AS IsIncludedColumn,
                i.filter_definition AS FilterDefinition
            FROM sys.indexes i
            INNER JOIN sys.tables t ON i.object_id = t.object_id
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            LEFT JOIN sys.index_columns ic ON i.object_id = ic.object_id
                AND i.index_id = ic.index_id
            LEFT JOIN sys.columns c ON ic.object_id = c.object_id
                AND ic.column_id = c.column_id
            WHERE s.name = @schema
                AND t.name = @table
                AND i.name IS NOT NULL
            ORDER BY
                i.is_primary_key DESC,
                i.is_unique DESC,
                i.name,
                ic.key_ordinal,
                ic.index_column_id
        `);

        if (result.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'TABLE_NOT_FOUND',
                    message: `Table "${schemaName}.${tableName}" not found or has no indexes.`,
                    suggestion: 'Use the "list_tables" tool to see available tables.',
                },
            };
        }

        // Group columns by index
        const indexMap = new Map<string, TableIndex>();

        for (const row of result.recordset) {
            const indexName = row.IndexName;

            if (!indexMap.has(indexName)) {
                indexMap.set(indexName, {
                    name: indexName,
                    type: row.IndexType,
                    isUnique: row.IsUnique,
                    isPrimaryKey: row.IsPrimaryKey,
                    columns: [],
                    filterDefinition: row.FilterDefinition,
                });
            }

            const index = indexMap.get(indexName)!;
            index.columns.push({
                name: row.ColumnName,
                isDescending: row.IsDescending,
                isIncluded: row.IsIncludedColumn,
            });
        }

        const data = Array.from(indexMap.values());
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}