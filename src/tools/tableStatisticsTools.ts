import { getPool } from '../config/database';
import { TableStatistics, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * Get statistics for a specific table including row count, size, and timestamps
 * @param tableName Name of the table
 * @param schema Schema name (default: dbo)
 */
export async function getTableStatistics(
    tableName: string,
    schema?: string
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        // Get table statistics including row count and size information
        const result = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{
                SchemaName: string;
                TableName: string;
                RowCount: number;
                DataSizeMB: number;
                IndexSizeMB: number;
                TotalSizeMB: number;
                CreateDate: Date;
                ModifyDate: Date | null;
            }>(`
            SELECT
                s.name AS SchemaName,
                t.name AS TableName,
                SUM(p.rows) AS [RowCount],
                CAST(SUM(a.total_pages) * 8.0 / 1024.0 AS DECIMAL(10, 2)) AS DataSizeMB,
                CAST(SUM(a.used_pages) * 8.0 / 1024.0 AS DECIMAL(10, 2)) AS IndexSizeMB,
                CAST(SUM(a.total_pages) * 8.0 / 1024.0 AS DECIMAL(10, 2)) AS TotalSizeMB,
                t.create_date AS CreateDate,
                t.modify_date AS ModifyDate
            FROM sys.tables t
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            INNER JOIN sys.indexes i ON t.object_id = i.object_id
            INNER JOIN sys.partitions p ON i.object_id = p.object_id AND i.index_id = p.index_id
            INNER JOIN sys.allocation_units a ON p.partition_id = a.container_id
            WHERE s.name = @schema
                AND t.name = @table
                AND i.index_id IN (0, 1)
            GROUP BY
                s.name,
                t.name,
                t.create_date,
                t.modify_date
        `);

        if (result.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'TABLE_NOT_FOUND',
                    message: `Table "${schemaName}.${tableName}" not found.`,
                    suggestion: 'Use the "list_tables" tool to see available tables.',
                },
            };
        }

        const row = result.recordset[0];
        const data: TableStatistics = {
            schema: row.SchemaName,
            name: row.TableName,
            rowCount: row.RowCount,
            dataSizeMB: parseFloat(row.DataSizeMB.toString()),
            indexSizeMB: parseFloat(row.IndexSizeMB.toString()),
            totalSizeMB: parseFloat(row.TotalSizeMB.toString()),
            createdAt: row.CreateDate,
            lastModified: row.ModifyDate,
        };

        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}