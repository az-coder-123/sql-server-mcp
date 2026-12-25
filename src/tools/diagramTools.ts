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

/** Name after the "schema." prefix of a node id (table names may contain dots). */
function nodeName(id: string): string {
    return id.slice(id.indexOf('.') + 1);
}

/** Mermaid entity and attribute names allow letters, digits, _ and -. */
function mermaidName(name: string): string {
    return name.replace(/[^\w-]/g, '_');
}

function columnName(column: string): string {
    return column.replace(/ PK$/, '');
}

function isPrimaryKey(column: string): boolean {
    return column.endsWith(' PK');
}

/**
 * Relationship lines point from the referenced table (the "one" side) to the table that
 * holds the foreign key (the "many" side, or "one" for a unique foreign key).
 */
function generateMermaidDiagram(tables: TableNode[], relationships: RelationshipEdge[]): string {
    const lines: string[] = ['erDiagram'];

    for (const table of tables) {
        lines.push(`    ${mermaidName(table.name)} {`);
        table.columns.forEach((column, i) => {
            const type = mermaidName(table.columnTypes?.[i] ?? 'column');
            const comment = table.isView && i === 0 ? ' "view"' : '';
            lines.push(`        ${type} ${mermaidName(columnName(column))}${isPrimaryKey(column) ? ' PK' : ''}${comment}`);
        });
        lines.push('    }');
    }

    for (const rel of relationships) {
        const cardinality = rel.type === 'one-to-one' ? '||--o|' : rel.type === 'one-to-many' ? '||--o{' : '}o--o{';
        const label = rel.label.replace(/"/g, "'");
        lines.push(`    ${mermaidName(nodeName(rel.to))} ${cardinality} ${mermaidName(nodeName(rel.from))} : "${label}"`);
    }

    return lines.join('\n');
}

function generatePlantUMLDiagram(tables: TableNode[], relationships: RelationshipEdge[]): string {
    const lines: string[] = ['@startuml', 'hide circle', 'skinparam linetype ortho'];
    const alias = (name: string) => `e_${name.replace(/\W/g, '_')}`;

    for (const table of tables) {
        const stereotype = table.isView ? ' <<VIEW>>' : '';
        lines.push(`entity "${table.name.replace(/"/g, "'")}" as ${alias(table.name)}${stereotype} {`);
        table.columns.forEach((column, i) => {
            const type = table.columnTypes?.[i] ? ` : ${table.columnTypes[i]}` : '';
            lines.push(`    ${isPrimaryKey(column) ? '* ' : ''}${columnName(column)}${type}`);
        });
        lines.push('}');
    }

    for (const rel of relationships) {
        const cardinality = rel.type === 'one-to-one' ? '||--o|' : rel.type === 'one-to-many' ? '||--o{' : '}o--o{';
        lines.push(`${alias(nodeName(rel.to))} ${cardinality} ${alias(nodeName(rel.from))} : ${rel.label}`);
    }

    lines.push('@enduml');
    return lines.join('\n');
}

/** Escapes text for Graphviz HTML-like labels. */
function htmlEscape(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Escapes text for a double-quoted Graphviz ID or label. */
function dotQuote(text: string): string {
    return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function generateDotDiagram(tables: TableNode[], relationships: RelationshipEdge[]): string {
    const lines: string[] = [
        'digraph ERD {',
        '    rankdir=LR;',
        '    node [shape=plaintext, fontsize=10];',
        '    edge [fontsize=9];',
    ];

    for (const table of tables) {
        const tableType = table.isView ? ' (VIEW)' : '';
        lines.push(`    ${dotQuote(table.name)} [label=<`);
        lines.push(`        <TABLE BORDER="0" CELLBORDER="1" CELLSPACING="0">`);
        lines.push(`            <TR><TD BGCOLOR="#DDDDDD">${htmlEscape(table.name)}${tableType}</TD></TR>`);
        for (const column of table.columns) {
            const color = isPrimaryKey(column) ? '#FFD700' : '#FFFFFF';
            lines.push(`            <TR><TD BGCOLOR="${color}">${htmlEscape(columnName(column))}</TD></TR>`);
        }
        lines.push(`        </TABLE>>];`);
    }

    for (const rel of relationships) {
        const cardinality = rel.type === 'one-to-one' ? '[1..1]' : rel.type === 'one-to-many' ? '[1..1] [0..*]' : '[0..*] [0..*]';
        lines.push(
            `    ${dotQuote(nodeName(rel.from))} -> ${dotQuote(nodeName(rel.to))} [label=${dotQuote(`${rel.label}\n${cardinality}`)}];`
        );
    }

    lines.push('}');
    return lines.join('\n');
}
