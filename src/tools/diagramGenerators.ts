import { RelationshipEdge, TableNode } from '../types';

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
export function generateMermaidDiagram(tables: TableNode[], relationships: RelationshipEdge[]): string {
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

export function generatePlantUMLDiagram(tables: TableNode[], relationships: RelationshipEdge[]): string {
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

export function generateDotDiagram(tables: TableNode[], relationships: RelationshipEdge[]): string {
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
