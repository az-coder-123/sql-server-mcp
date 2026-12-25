import { getPool } from '../config/database';
import {
    EntityRelationshipDiagram,
    RelationshipEdge,
    TableNode,
    ToolResult,
} from '../types';
import { mapSqlError } from '../utils/errorMapper';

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
                .query<{ columnName: string; isPk: number }>(`
                SELECT 
                    c.name AS columnName,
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
                    .query<{ columnName: string }>(`
                    SELECT c.name AS columnName
                    FROM sys.columns c
                    WHERE c.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@view))
                    ORDER BY c.column_id
                `);

                const columns = columnsResult.recordset.map((r) => r.columnName);

                tableNodes.push({
                    id: `${schemaName}.${viewName}`,
                    name: viewName,
                    columns,
                    isView: true,
                });
            }
        }

        // Get foreign key relationships
        const fksResult = await pool
            .request()
            .input('schema', schemaName)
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

function generateMermaidDiagram(tables: TableNode[], relationships: RelationshipEdge[]): string {
    let lines: string[] = ['erDiagram'];

    // Add tables and columns
    for (const table of tables) {
        const tableType = table.isView ? 'VIEW' : 'TABLE';
        lines.push(`    ${table.name} {"${tableType}"}`);
        for (const column of table.columns) {
            lines.push(`        ${table.name} ||--o{ ${column}`);
        }
    }

    // Add relationships
    for (const rel of relationships) {
        const fromName = rel.from.split('.')[1];
        const toName = rel.to.split('.')[1];

        let cardinality: string;
        if (rel.type === 'one-to-one') {
            cardinality = '||--||';
        } else if (rel.type === 'one-to-many') {
            cardinality = '||--o{';
        } else {
            cardinality = '}o--o{';
        }

        lines.push(`    ${fromName} ${cardinality} ${toName} : "${rel.label}"`);
    }

    return lines.join('\n');
}

function generatePlantUMLDiagram(tables: TableNode[], relationships: RelationshipEdge[]): string {
    let lines: string[] = ['@startuml', 'hide circle', 'skinparam linetype ortho'];

    // Add tables
    for (const table of tables) {
        const tableType = table.isView ? '<<VIEW>>' : '';
        lines.push(`entity "${table.name}" ${tableType} {`);

        for (const column of table.columns) {
            const colName = column.replace(' PK', '').replace(' FK', '');
            const isPk = column.includes(' PK');
            const fk = column.includes(' FK');
            const modifiers = isPk ? '* ' : fk ? '?' : '';
            lines.push(`    ${modifiers}${colName}`);
        }

        lines.push('}');
    }

    // Add relationships
    for (const rel of relationships) {
        const fromName = rel.from.split('.')[1];
        const toName = rel.to.split('.')[1];

        let cardinality: string;
        if (rel.type === 'one-to-one') {
            cardinality = '"1..1" -- "1..1"';
        } else if (rel.type === 'one-to-many') {
            cardinality = '"1..1" -- "0..*"';
        } else {
            cardinality = '"0..*" -- "0..*"';
        }

        lines.push(`${fromName} ${cardinality} ${toName} : ${rel.label}`);
    }

    lines.push('@enduml');
    return lines.join('\n');
}

function generateDotDiagram(tables: TableNode[], relationships: RelationshipEdge[]): string {
    let lines: string[] = [
        'digraph ERD {',
        '    rankdir=LR;',
        '    node [shape=plaintext, fontsize=10];',
        '    edge [fontsize=9];',
    ];

    // Add tables
    for (const table of tables) {
        const tableType = table.isView ? ' (VIEW)' : '';
        lines.push(`    "${table.name}" [label=<`);
        lines.push(`        <TABLE BORDER="0" CELLBORDER="1" CELLSPACING="0">`);
        lines.push(`            <TR><TD BGCOLOR="#DDDDDD">${table.name}${tableType}</TD></TR>`);

        for (const column of table.columns) {
            const colName = column.replace(' PK', '').replace(' FK', '');
            const isPk = column.includes(' PK');
            const fk = column.includes(' FK');
            const color = isPk ? '#FFD700' : fk ? '#87CEEB' : '#FFFFFF';
            lines.push(`            <TR><TD BGCOLOR="${color}">${colName}</TD></TR>`);
        }

        lines.push(`        </TABLE>>];`);
    }

    // Add relationships
    for (const rel of relationships) {
        const fromName = rel.from.split('.')[1];
        const toName = rel.to.split('.')[1];

        let label: string;
        if (rel.type === 'one-to-one') {
            label = `[1..1]`;
        } else if (rel.type === 'one-to-many') {
            label = `[1..1] [0..*]`;
        } else {
            label = `[0..*] [0..*]`;
        }

        lines.push(`    "${fromName}" -> "${toName}" [label="${rel.label}\\n${label}"];`);
    }

    lines.push('}');
    return lines.join('\n');
}