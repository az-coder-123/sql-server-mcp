import { getPool } from '../config/database';
import {
    ColumnDocumentation,
    ForeignKeyDoc,
    SchemaDocumentation,
    TableDocumentation,
    ToolResult,
    ViewDocumentation,
} from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * Generate comprehensive schema documentation
 * @param schema Schema name to document (default: all schemas)
 * @param includeViews Include views in documentation (default: true)
 */
export async function generateSchemaDocumentation(
    schema?: string,
    includeViews: boolean = true
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        // Get all schemas or specific schema
        const schemaResult = await pool.request().query<{ name: string }>(`
            SELECT name
            FROM sys.schemas
            WHERE schema_id > 4 AND schema_id <> 16384
            ${schema ? "AND name = @schema" : ''}
            ORDER BY name
        `);

        const documentations: SchemaDocumentation[] = [];

        for (const schemaRow of schemaResult.recordset) {
            const schemaName = schemaRow.name;

            // Get tables
            const tablesResult = await pool
                .request()
                .input('schema', schemaName)
                .query<{ tableName: string }>(`
                SELECT t.name AS tableName
                FROM sys.tables t
                INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
                WHERE s.name = @schema
                ORDER BY t.name
            `);

            const tables: TableDocumentation[] = [];

            for (const tableRow of tablesResult.recordset) {
                const tableName = tableRow.tableName;

                // Get table description (from extended properties)
                const descResult = await pool
                    .request()
                    .input('schema', schemaName)
                    .input('table', tableName)
                    .query<{ value: string }>(`
                    SELECT value
                    FROM sys.extended_properties
                    WHERE major_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
                    AND minor_id = 0 AND class = 1
                `);

                const description = descResult.recordset[0]?.value || `Table ${schemaName}.${tableName}`;

                // Get columns
                const columnsResult = await pool
                    .request()
                    .input('schema', schemaName)
                    .input('table', tableName)
                    .query<{ column: string; type: string; max_length: number; is_nullable: boolean; default_value: string }>(`
                    SELECT
                        c.name AS [column],
                        UPPER(t.name) + 
                        CASE 
                            WHEN t.name IN ('varchar', 'char', 'nvarchar', 'nchar', 'binary', 'varbinary') THEN '(' + 
                                CASE WHEN c.max_length = -1 THEN 'MAX' ELSE CAST(c.max_length AS VARCHAR(10)) END + ')'
                            WHEN t.name IN ('decimal', 'numeric') THEN '(' + CAST(c.precision AS VARCHAR(10)) + ',' + CAST(c.scale AS VARCHAR(10)) + ')'
                            WHEN t.name IN ('float', 'real') THEN ''
                            WHEN t.name IN ('datetime2', 'datetimeoffset', 'time') THEN '(' + CAST(c.scale AS VARCHAR(10)) + ')'
                            ELSE ''
                        END AS type,
                        c.max_length,
                        c.is_nullable,
                        dc.definition AS default_value
                    FROM sys.columns c
                    INNER JOIN sys.types t ON c.user_type_id = t.user_type_id
                    LEFT JOIN sys.default_constraints dc ON c.default_object_id = dc.object_id
                    WHERE c.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
                    ORDER BY c.column_id
                `);

                const columns: ColumnDocumentation[] = [];

                for (const colRow of columnsResult.recordset) {
                    // Get PK status
                    const pkResult = await pool
                        .request()
                        .input('schema', schemaName)
                        .input('table', tableName)
                        .input('column', colRow.column)
                        .query<{ isPk: number }>(`
                        SELECT TOP 1 1 AS isPk
                        FROM sys.indexes i
                        INNER JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
                        WHERE i.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
                        AND i.is_primary_key = 1
                        AND ic.column_id = COLUMNPROPERTY(i.object_id, @column, 'ColumnId')
                    `);

                    const isPrimaryKey = pkResult.recordset.length > 0;

                    // Get FK status
                    const fkResult = await pool
                        .request()
                        .input('schema', schemaName)
                        .input('table', tableName)
                        .input('column', colRow.column)
                        .query<{ isFk: number }>(`
                        SELECT TOP 1 1 AS isFk
                        FROM sys.foreign_keys fk
                        INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
                        WHERE fkc.parent_object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
                        AND COL_NAME(fkc.parent_object_id, fkc.parent_column_id) = @column
                    `);

                    const isForeignKey = fkResult.recordset.length > 0;

                    columns.push({
                        name: colRow.column,
                        dataType: colRow.type,
                        maxLength: colRow.max_length === -1 ? null : colRow.max_length,
                        isNullable: Boolean(colRow.is_nullable), // mssql returns bit as boolean
                        isPrimaryKey,
                        isForeignKey,
                        defaultValue: colRow.default_value,
                    });
                }

                // Get indexes
                const indexesResult = await pool
                    .request()
                    .input('schema', schemaName)
                    .input('table', tableName)
                    .query<{ indexName: string }>(`
                    SELECT i.name AS indexName
                    FROM sys.indexes i
                    WHERE i.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
                    AND i.type_desc <> 'HEAP'
                    ORDER BY i.name
                `);

                const indexes = indexesResult.recordset.map((r) => r.indexName);

                // Get constraints
                const constraintsResult = await pool
                    .request()
                    .input('schema', schemaName)
                    .input('table', tableName)
                    .query<{ constraintName: string }>(`
                    SELECT c.name AS constraintName
                    FROM sys.objects c
                    WHERE c.parent_object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
                    AND c.type IN ('PK', 'UQ', 'CK', 'D')
                    ORDER BY c.name
                `);

                const constraints = constraintsResult.recordset.map((r) => r.constraintName);

                // Get foreign keys
                const fksResult = await pool
                    .request()
                    .input('schema', schemaName)
                    .input('table', tableName)
                    .query<{ fk_name: string; fk_col: string; ref_schema: string; ref_table: string; ref_col: string }>(`
                    SELECT
                        fk.name AS fk_name,
                        COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS fk_col,
                        OBJECT_SCHEMA_NAME(fkc.referenced_object_id) AS ref_schema,
                        OBJECT_NAME(fkc.referenced_object_id) AS ref_table,
                        COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) AS ref_col
                    FROM sys.foreign_keys fk
                    INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
                    WHERE fkc.parent_object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
                    ORDER BY fk.name
                `);

                const foreignKeys: ForeignKeyDoc[] = fksResult.recordset.map((r) => ({
                    constraintName: r.fk_name,
                    column: r.fk_col,
                    referencedSchema: r.ref_schema,
                    referencedTable: r.ref_table,
                    referencedColumn: r.ref_col,
                }));

                // Get row estimate
                const rowCountResult = await pool
                    .request()
                    .input('schema', schemaName)
                    .input('table', tableName)
                    .query<{ rowCount: number }>(`
                    SELECT SUM(p.rows) AS [rowCount]
                    FROM sys.tables t
                    INNER JOIN sys.indexes i ON t.object_id = i.object_id
                    INNER JOIN sys.partitions p ON i.object_id = p.object_id AND i.index_id = p.index_id
                    INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
                    WHERE s.name = @schema AND t.name = @table AND i.index_id IN (0, 1)
                    GROUP BY t.object_id
                `);

                const rowEstimate = rowCountResult.recordset[0]?.rowCount || 0;

                // Get last modified date
                const modifiedResult = await pool
                    .request()
                    .input('schema', schemaName)
                    .input('table', tableName)
                    .query<{ lastModified: Date }>(`
                    SELECT MAX(s.modify_date) AS lastModified
                    FROM sys.tables t
                    INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
                    WHERE s.name = @schema AND t.name = @table
                `);

                const lastModified = modifiedResult.recordset[0]?.lastModified || new Date();

                tables.push({
                    schema: schemaName,
                    tableName,
                    description,
                    columns,
                    indexes,
                    constraints,
                    foreignKeys,
                    rowEstimate,
                    lastModified,
                });
            }

            // Get views
            const views: ViewDocumentation[] = [];

            if (includeViews) {
                const viewsResult = await pool
                    .request()
                    .input('schema', schemaName)
                    .query<{ viewName: string; definition: string }>(`
                    SELECT 
                        v.name AS viewName,
                        m.definition
                    FROM sys.views v
                    INNER JOIN sys.sql_modules m ON v.object_id = m.object_id
                    INNER JOIN sys.schemas s ON v.schema_id = s.schema_id
                    WHERE s.name = @schema
                    ORDER BY v.name
                `);

                for (const viewRow of viewsResult.recordset) {
                    const viewName = viewRow.viewName;
                    const definition = viewRow.definition;

                    // Get referenced tables
                    const refsResult = await pool
                        .request()
                        .input('schema', schemaName)
                        .input('view', viewName)
                        .query<{ refTable: string }>(`
                        SELECT DISTINCT OBJECT_SCHEMA_NAME(referenced_id) + '.' + OBJECT_NAME(referenced_id) AS refTable
                        FROM sys.sql_expression_dependencies
                        WHERE referencing_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@view))
                        AND referenced_class = 1
                        ORDER BY refTable
                    `);

                    const referencedTables = refsResult.recordset.map((r) => r.refTable);

                    views.push({
                        schema: schemaName,
                        viewName,
                        description: `View ${schemaName}.${viewName}`,
                        definition,
                        referencedTables,
                    });
                }
            }

            documentations.push({
                schemaName,
                description: `Schema ${schemaName}`,
                tables,
                views,
                createdAt: new Date(),
            });
        }

        // Return single schema if specified, otherwise return all
        if (schema) {
            return { success: true, data: documentations[0] };
        }

        return { success: true, data: documentations };
    } catch (err) {
        return mapSqlError(err);
    }
}