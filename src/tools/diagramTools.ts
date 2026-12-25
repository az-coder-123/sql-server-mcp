import { getPool } from '../config/database';
import { EntityRelationshipDiagram, RelationshipEdge, TableNode, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { generateDotDiagram, generateMermaidDiagram, generatePlantUMLDiagram } from './diagramGenerators';

/**
 * Create entity relationship diagram for a schema
 * @param schema Schema name to diagram
 * @param format Diagram format: 'mermaid', 'plantuml', or 'dot'
 * @param includeViews Include views in diagram (default: false)
 */
export async function createEntityRelationshipDiagram(
    schema: string,
    format: 'mermaid' | 'plantuml' | 'dot' = 'mermaid',
    includeViews: boolean = false
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        // Verify schema exists
        const schemaResult = await pool
            .request()
            .input('schema', schemaName)
            .query<{ exists: number }>(`
            SELECT 1 AS [exists]
            FROM sys.schemas
            WHERE name = @schema
        `);

        if (schemaResult.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'SCHEMA_NOT_FOUND',
                    message: `Schema "${schemaName}" not found.`,
                    suggestion: 'Use the "list_schemas" tool to see available schemas.',
                },
            };
        }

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

        const tableNodes: TableNode[] = [];

        for (const tableRow of tablesResult.recordset) {
            const tableName = tableRow.tableName;

            // Get columns
            const columnsResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .query<{ columnName: string; dataType: string; isPk: number }>(`
                SELECT
                    c.name AS columnName,
                    TYPE_NAME(c.user_type_id) AS dataType,
                    ic.index_id AS isPk
                FROM sys.columns c
                LEFT JOIN sys.indexes i ON i.object_id = c.object_id AND i.is_primary_key = 1
                LEFT JOIN sys.index_columns ic ON i.object_id = ic.object_id 
                    AND i.index_id = ic.index_id AND ic.column_id = c.column_id
                WHERE c.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
                ORDER BY c.column_id
            `);

            const columns = columnsResult.recordset.map((r) => {
                const suffix = r.isPk ? ' PK' : '';
                return `${r.columnName}${suffix}`;
            });

            tableNodes.push({
                id: `${schemaName}.${tableName}`,
                name: tableName,
                columns,
                columnTypes: columnsResult.recordset.map((r) => r.dataType),
                isView: false,
            });
        }

        // Get views if requested
        if (includeViews) {
            const viewsResult = await pool
                .request()
                .input('schema', schemaName)
                .query<{ viewName: string }>(`
                SELECT v.name AS viewName
                FROM sys.views v
                INNER JOIN sys.schemas s ON v.schema_id = s.schema_id
                WHERE s.name = @schema
                ORDER BY v.name
            `);

            for (const viewRow of viewsResult.recordset) {
                const viewName = viewRow.viewName;

                // Get columns
                const columnsResult = await pool
                    .request()
                    .input('schema', schemaName)
                    .input('view', viewName)
                    .query<{ columnName: string; dataType: string }>(`
                    SELECT c.name AS columnName, TYPE_NAME(c.user_type_id) AS dataType
                    FROM sys.columns c
                    WHERE c.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@view))
                    ORDER BY c.column_id
                `);

                const columns = columnsResult.recordset.map((r) => r.columnName);

                tableNodes.push({
                    id: `${schemaName}.${viewName}`,
                    name: viewName,
                    columns,
                    columnTypes: columnsResult.recordset.map((r) => r.dataType),
                    isView: true,
                });
            }
        }

        // Get foreign key relationships
        const fksResult = await pool
            .request()
            .input('schema', schemaName)
            .input('includeViews', includeViews ? 1 : 0)
            .query<{
                parentTable: string;
                parentColumn: string;
                refSchema: string;
                refTable: string;
                refColumn: string;
                fkName: string;
            }>(`
            SELECT DISTINCT
                OBJECT_NAME(fkc.parent_object_id) AS parentTable,
                COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS parentColumn,
                OBJECT_SCHEMA_NAME(fkc.referenced_object_id) AS refSchema,
                OBJECT_NAME(fkc.referenced_object_id) AS refTable,
                COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) AS refColumn,
                fk.name AS fkName
            FROM sys.foreign_keys fk
            INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
            WHERE OBJECT_SCHEMA_NAME(fkc.parent_object_id) = @schema
            AND (
                @includeViews = 1 
                OR EXISTS (
                    SELECT 1 FROM sys.tables t WHERE t.object_id = fkc.parent_object_id
                )
            )
            ORDER BY parentTable, fkName
        `);

        const relationships: RelationshipEdge[] = [];

        for (const fkRow of fksResult.recordset) {
            const from = `${schemaName}.${fkRow.parentTable}`;
            const to = `${fkRow.refSchema}.${fkRow.refTable}`;

            // Determine relationship type
            // Check if FK column is unique or part of unique constraint
            const uniqueCheck = await pool
                .request()
                .input('schema', schemaName)
                .input('table', fkRow.parentTable)
                .input('column', fkRow.parentColumn)
                .query<{ isUnique: number }>(`
                SELECT TOP 1 1 AS isUnique
                FROM sys.indexes i
                INNER JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
                WHERE i.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
                AND i.is_unique = 1
                AND ic.column_id = COLUMNPROPERTY(i.object_id, @column, 'ColumnId')
            `);

            const type: 'one-to-one' | 'one-to-many' | 'many-to-many' =
                uniqueCheck.recordset.length > 0 ? 'one-to-one' : 'one-to-many';

            const label = `${fkRow.fkName} (${fkRow.parentColumn} → ${fkRow.refColumn})`;

            relationships.push({ from, to, type, label });
        }

        // Generate diagram code based on format
        let diagramCode: string;

        if (format === 'mermaid') {
            diagramCode = generateMermaidDiagram(tableNodes, relationships);
        } else if (format === 'plantuml') {
            diagramCode = generatePlantUMLDiagram(tableNodes, relationships);
        } else {
            diagramCode = generateDotDiagram(tableNodes, relationships);
        }

        const diagram: EntityRelationshipDiagram = {
            schemaName,
            format,
            diagramCode,
            tables: tableNodes,
            relationships,
        };

        return { success: true, data: diagram };
    } catch (err) {
        return mapSqlError(err);
    }
}
