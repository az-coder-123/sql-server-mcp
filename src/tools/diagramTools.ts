import { ConnectionPool } from 'mssql';
import { getPool } from '../config/database';
import { EntityRelationshipDiagram, RelationshipEdge, TableNode, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { objectIdSql } from '../utils/sqlQuote';
import { toolError } from '../utils/toolResult';
import { generateDotDiagram, generateMermaidDiagram, generatePlantUMLDiagram } from './diagramGenerators';

type DiagramFormat = 'mermaid' | 'plantuml' | 'dot';

const SCHEMA_SQL = `
    SELECT 1 AS [exists]
    FROM sys.schemas
    WHERE name = @schema`;

const TABLES_SQL = `
    SELECT t.name AS tableName
    FROM sys.tables t
    INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
    WHERE s.name = @schema
    ORDER BY t.name`;

const TABLE_COLUMNS_SQL = `
    SELECT
        c.name AS columnName,
        TYPE_NAME(c.user_type_id) AS dataType,
        ic.index_id AS isPk
    FROM sys.columns c
    LEFT JOIN sys.indexes i ON i.object_id = c.object_id AND i.is_primary_key = 1
    LEFT JOIN sys.index_columns ic ON i.object_id = ic.object_id
        AND i.index_id = ic.index_id AND ic.column_id = c.column_id
    WHERE c.object_id = ${objectIdSql('table')}
    ORDER BY c.column_id`;

const VIEWS_SQL = `
    SELECT v.name AS viewName
    FROM sys.views v
    INNER JOIN sys.schemas s ON v.schema_id = s.schema_id
    WHERE s.name = @schema
    ORDER BY v.name`;

const VIEW_COLUMNS_SQL = `
    SELECT c.name AS columnName, TYPE_NAME(c.user_type_id) AS dataType
    FROM sys.columns c
    WHERE c.object_id = ${objectIdSql('view')}
    ORDER BY c.column_id`;

const FOREIGN_KEYS_SQL = `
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
    ORDER BY parentTable, fkName`;

interface ForeignKeyRow {
    parentTable: string;
    parentColumn: string;
    refSchema: string;
    refTable: string;
    refColumn: string;
    fkName: string;
}

const UNIQUE_CHECK_SQL = `
    SELECT TOP 1 1 AS isUnique
    FROM sys.indexes i
    INNER JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
    WHERE i.object_id = ${objectIdSql('table')}
        AND i.is_unique = 1
        AND ic.column_id = COLUMNPROPERTY(i.object_id, @column, 'ColumnId')`;

async function loadTableNodes(pool: ConnectionPool, schemaName: string): Promise<TableNode[]> {
    const tables = await pool.request().input('schema', schemaName).query<{ tableName: string }>(TABLES_SQL);
    const nodes: TableNode[] = [];
    for (const { tableName } of tables.recordset) {
        const columns = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{ columnName: string; dataType: string; isPk: number | null }>(TABLE_COLUMNS_SQL);
        nodes.push({
            id: `${schemaName}.${tableName}`,
            name: tableName,
            columns: columns.recordset.map((r) => `${r.columnName}${r.isPk ? ' PK' : ''}`),
            columnTypes: columns.recordset.map((r) => r.dataType),
            isView: false,
        });
    }
    return nodes;
}

async function loadViewNodes(pool: ConnectionPool, schemaName: string): Promise<TableNode[]> {
    const views = await pool.request().input('schema', schemaName).query<{ viewName: string }>(VIEWS_SQL);
    const nodes: TableNode[] = [];
    for (const { viewName } of views.recordset) {
        const columns = await pool
            .request()
            .input('schema', schemaName)
            .input('view', viewName)
            .query<{ columnName: string; dataType: string }>(VIEW_COLUMNS_SQL);
        nodes.push({
            id: `${schemaName}.${viewName}`,
            name: viewName,
            columns: columns.recordset.map((r) => r.columnName),
            columnTypes: columns.recordset.map((r) => r.dataType),
            isView: true,
        });
    }
    return nodes;
}

/** A foreign key whose column is covered by a unique index is one-to-one, otherwise one-to-many. */
async function loadRelationships(pool: ConnectionPool, schemaName: string): Promise<RelationshipEdge[]> {
    const foreignKeys = await pool.request().input('schema', schemaName).query<ForeignKeyRow>(FOREIGN_KEYS_SQL);
    const edges: RelationshipEdge[] = [];
    for (const fk of foreignKeys.recordset) {
        const unique = await pool
            .request()
            .input('schema', schemaName)
            .input('table', fk.parentTable)
            .input('column', fk.parentColumn)
            .query<{ isUnique: number }>(UNIQUE_CHECK_SQL);
        edges.push({
            from: `${schemaName}.${fk.parentTable}`,
            to: `${fk.refSchema}.${fk.refTable}`,
            type: unique.recordset.length > 0 ? 'one-to-one' : 'one-to-many',
            label: `${fk.fkName} (${fk.parentColumn} → ${fk.refColumn})`,
        });
    }
    return edges;
}

function renderDiagram(format: DiagramFormat, tables: TableNode[], relationships: RelationshipEdge[]): string {
    if (format === 'mermaid') return generateMermaidDiagram(tables, relationships);
    if (format === 'plantuml') return generatePlantUMLDiagram(tables, relationships);
    return generateDotDiagram(tables, relationships);
}

/**
 * Create entity relationship diagram for a schema
 * @param schema Schema name to diagram
 * @param format Diagram format: 'mermaid', 'plantuml', or 'dot'
 * @param includeViews Include views in diagram (default: false)
 */
export async function createEntityRelationshipDiagram(
    schema: string,
    format: DiagramFormat = 'mermaid',
    includeViews: boolean = false
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();
        const exists = await pool.request().input('schema', schemaName).query<{ exists: number }>(SCHEMA_SQL);
        if (exists.recordset.length === 0) {
            return toolError('SCHEMA_NOT_FOUND', `Schema "${schemaName}" not found.`, 'Use the "list_schemas" tool to see available schemas.');
        }

        const tables = await loadTableNodes(pool, schemaName);
        if (includeViews) {
            tables.push(...(await loadViewNodes(pool, schemaName)));
        }
        const relationships = await loadRelationships(pool, schemaName);
        const diagram: EntityRelationshipDiagram = {
            schemaName,
            format,
            diagramCode: renderDiagram(format, tables, relationships),
            tables,
            relationships,
        };
        return { success: true, data: diagram };
    } catch (err) {
        return mapSqlError(err);
    }
}
