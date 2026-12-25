import { getPool } from '../config/database';
import {
    ColumnChange,
    ColumnDefinition,
    ComparisonSummary,
    ConstraintChange,
    IndexChange,
    ProcedureChange,
    SchemaComparison,
    TableChange,
    ToolResult,
    ViewChange,
} from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { ChangeType, diffMaps } from '../utils/diffMaps';
import { quoteIdentifier } from '../utils/sqlQuote';

type Pool = Awaited<ReturnType<typeof getPool>>;

/** One side of the comparison. Catalog views are prefixed with the database, so no OBJECT_ID() is used. */
interface Side {
    schema: string;
    /** "sys" or "[OtherDb].sys". */
    sys: string;
}

async function readMap<T>(
    pool: Pool,
    side: Side,
    sql: string,
    toEntry: (row: Record<string, unknown>) => [string, T],
    table?: string
): Promise<Map<string, T>> {
    const request = pool.request().input('schema', side.schema);
    if (table !== undefined) {
        request.input('table', table);
    }
    const result = await request.query(sql);
    return new Map(result.recordset.map((row: Record<string, unknown>) => toEntry(row)));
}

/** Joins that restrict a catalog view aliased `x` (with object_id) to @schema.@table. */
const onTable = (sys: string) => `
    INNER JOIN ${sys}.tables tb ON x.object_id = tb.object_id
    INNER JOIN ${sys}.schemas sc ON tb.schema_id = sc.schema_id
    WHERE sc.name = @schema AND tb.name = @table`;

function readTables(pool: Pool, side: Side) {
    return readMap(pool, side, `
        SELECT t.name AS name FROM ${side.sys}.tables t
        INNER JOIN ${side.sys}.schemas s ON t.schema_id = s.schema_id
        WHERE s.name = @schema`, (r) => [String(r.name), true]);
}

function readColumns(pool: Pool, side: Side, table: string) {
    return readMap<ColumnDefinition>(pool, side, `
        SELECT x.name AS name,
            UPPER(ty.name) + CASE
                WHEN ty.name IN ('varchar', 'char', 'varbinary', 'binary', 'nvarchar', 'nchar') THEN '(' +
                    CASE WHEN x.max_length = -1 THEN 'MAX'
                         WHEN ty.name IN ('nvarchar', 'nchar') THEN CAST(x.max_length / 2 AS VARCHAR(10))
                         ELSE CAST(x.max_length AS VARCHAR(10)) END + ')'
                WHEN ty.name IN ('decimal', 'numeric') THEN '(' + CAST(x.precision AS VARCHAR(10)) + ',' + CAST(x.scale AS VARCHAR(10)) + ')'
                ELSE '' END AS dataType,
            x.is_nullable AS isNullable,
            dc.definition AS defaultValue,
            CASE WHEN x.max_length = -1 THEN -1
                 WHEN ty.name IN ('nvarchar', 'nchar') THEN x.max_length / 2
                 ELSE x.max_length END AS maxLength
        FROM ${side.sys}.columns x
        INNER JOIN ${side.sys}.types ty ON x.user_type_id = ty.user_type_id
        LEFT JOIN ${side.sys}.default_constraints dc ON x.default_object_id = dc.object_id
        ${onTable(side.sys)}`, (r) => [
        String(r.name),
        {
            dataType: String(r.dataType),
            isNullable: Boolean(r.isNullable),
            defaultValue: (r.defaultValue as string | null) ?? null,
            maxLength: (r.maxLength as number | null) ?? null,
        },
    ], table);
}

/** Index name -> CREATE INDEX statement (key columns in order, then INCLUDE). */
function readIndexes(pool: Pool, side: Side, table: string) {
    const columnList = (included: 0 | 1) => `STUFF((
        SELECT ', ' + QUOTENAME(c.name) + ${included ? "''" : "CASE WHEN ic.is_descending_key = 1 THEN ' DESC' ELSE ' ASC' END"}
        FROM ${side.sys}.index_columns ic
        INNER JOIN ${side.sys}.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
        WHERE ic.object_id = x.object_id AND ic.index_id = x.index_id AND ic.is_included_column = ${included}
        ORDER BY ic.key_ordinal, ic.index_column_id
        FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, '')`;
    return readMap(pool, side, `
        SELECT x.name AS name,
            'CREATE ' + CASE WHEN x.is_unique = 1 THEN 'UNIQUE ' ELSE '' END + x.type_desc + ' INDEX ' +
            QUOTENAME(x.name) + ' ON ' + QUOTENAME(sc.name) + '.' + QUOTENAME(tb.name) +
            ' (' + ISNULL(${columnList(0)}, '') + ')' +
            ISNULL(' INCLUDE (' + ${columnList(1)} + ')', '') AS definition
        FROM ${side.sys}.indexes x
        ${onTable(side.sys)} AND x.type <> 0`, (r) => [String(r.name), String(r.definition)], table);
}

function readConstraints(pool: Pool, side: Side, table: string) {
    return readMap(pool, side, `
        SELECT x.name AS name,
            CASE x.type WHEN 'F' THEN 'FOREIGN KEY' WHEN 'PK' THEN 'PRIMARY KEY' WHEN 'UQ' THEN 'UNIQUE'
                        WHEN 'C' THEN 'CHECK ' + ISNULL(ck.definition, '') END AS definition
        FROM ${side.sys}.objects x
        LEFT JOIN ${side.sys}.check_constraints ck ON x.object_id = ck.object_id
        INNER JOIN ${side.sys}.tables tb ON x.parent_object_id = tb.object_id
        INNER JOIN ${side.sys}.schemas sc ON tb.schema_id = sc.schema_id
        WHERE sc.name = @schema AND tb.name = @table AND x.type IN ('PK', 'F', 'UQ', 'C')`,
        (r) => [String(r.name), String(r.definition)], table);
}

function readModules(pool: Pool, side: Side, catalog: 'views' | 'procedures') {
    return readMap(pool, side, `
        SELECT o.name AS name, m.definition AS definition
        FROM ${side.sys}.${catalog} o
        INNER JOIN ${side.sys}.sql_modules m ON o.object_id = m.object_id
        INNER JOIN ${side.sys}.schemas s ON o.schema_id = s.schema_id
        WHERE s.name = @schema`, (r) => [String(r.name), String(r.definition)]);
}

/** The index statement without its ON clause, so equal indexes in different schemas compare equal. */
const indexShape = (definition: string) => definition.replace(/ ON \[[^\]]*(?:\]\][^\]]*)*\]\.\[[^\]]*(?:\]\][^\]]*)*\]/, '');

async function compareTable(pool: Pool, source: Side, target: Side, tableName: string): Promise<TableChange | null> {
    const [srcCols, tgtCols, srcIdx, tgtIdx, srcCons, tgtCons] = await Promise.all([
        readColumns(pool, source, tableName),
        readColumns(pool, target, tableName),
        readIndexes(pool, source, tableName),
        readIndexes(pool, target, tableName),
        readConstraints(pool, source, tableName),
        readConstraints(pool, target, tableName),
    ]);

    const columnChanges: ColumnChange[] = diffMaps(srcCols, tgtCols, (a, b) =>
        a.dataType === b.dataType && a.isNullable === b.isNullable && a.defaultValue === b.defaultValue && a.maxLength === b.maxLength
    ).map((c) => ({ columnName: c.name, changeType: c.changeType, oldDefinition: c.oldValue, newDefinition: c.newValue }));

    // A changed index is dropped and recreated under the same name.
    const indexChanges: IndexChange[] = diffMaps(srcIdx, tgtIdx, (a, b) => indexShape(a) === indexShape(b)).flatMap((c) =>
        c.changeType === 'modified'
            ? [
                  { indexName: c.name, changeType: 'removed' as const, definition: c.oldValue },
                  { indexName: c.name, changeType: 'added' as const, definition: c.newValue },
              ]
            : [{ indexName: c.name, changeType: c.changeType, definition: c.oldValue ?? c.newValue }]
    );

    const constraintChanges: ConstraintChange[] = diffMaps(srcCons, tgtCons).map((c) => ({
        constraintName: c.name,
        changeType: c.changeType,
        definition: c.newValue ?? c.oldValue,
    }));

    if (columnChanges.length + indexChanges.length + constraintChanges.length === 0) {
        return null;
    }
    return { tableName, changeType: 'modified', columnChanges, indexChanges, constraintChanges };
}

const count = (changes: { changeType: ChangeType }[], type: ChangeType) => changes.filter((c) => c.changeType === type).length;

function summarize(tableChanges: TableChange[], viewChanges: ViewChange[], procedureChanges: ProcedureChange[]): ComparisonSummary {
    return {
        tablesAdded: count(tableChanges, 'added'),
        tablesModified: count(tableChanges, 'modified'),
        tablesRemoved: count(tableChanges, 'removed'),
        viewsAdded: count(viewChanges, 'added'),
        viewsModified: count(viewChanges, 'modified'),
        viewsRemoved: count(viewChanges, 'removed'),
        proceduresAdded: count(procedureChanges, 'added'),
        proceduresModified: count(procedureChanges, 'modified'),
        proceduresRemoved: count(procedureChanges, 'removed'),
    };
}

/** Tables only on one side, then tables on both sides that differ. */
async function compareTables(pool: Pool, source: Side, target: Side): Promise<TableChange[]> {
    const [srcTables, tgtTables] = await Promise.all([readTables(pool, source), readTables(pool, target)]);
    const changes: TableChange[] = diffMaps(srcTables, tgtTables).map((c) => ({
        tableName: c.name,
        changeType: c.changeType,
        columnChanges: [],
        indexChanges: [],
        constraintChanges: [],
    }));
    for (const tableName of srcTables.keys()) {
        if (tgtTables.has(tableName)) {
            const change = await compareTable(pool, source, target, tableName);
            if (change) changes.push(change);
        }
    }
    return changes;
}

async function compareModules(pool: Pool, source: Side, target: Side, kind: 'views' | 'procedures') {
    return diffMaps(await readModules(pool, source, kind), await readModules(pool, target, kind));
}

/**
 * Compare two schemas (or the same schema in another database) to identify differences.
 * "added" means present only in the target, "removed" present only in the source.
 * @param sourceSchema Source schema name (default: dbo)
 * @param targetSchema Target schema name (default: dbo)
 * @param targetDatabase Target database name (default: same as current)
 */
export async function compareSchemas(
    sourceSchema: string = 'dbo',
    targetSchema: string = 'dbo',
    targetDatabase?: string
): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const source: Side = { schema: sourceSchema || 'dbo', sys: 'sys' };
        const target: Side = {
            schema: targetSchema || 'dbo',
            sys: targetDatabase ? `${quoteIdentifier(targetDatabase)}.sys` : 'sys',
        };
        const tableChanges = await compareTables(pool, source, target);
        const viewChanges: ViewChange[] = (await compareModules(pool, source, target, 'views')).map((c) => ({
            viewName: c.name,
            changeType: c.changeType,
            oldDefinition: c.oldValue,
            newDefinition: c.newValue,
        }));
        const procedureChanges: ProcedureChange[] = (await compareModules(pool, source, target, 'procedures')).map((c) => ({
            procedureName: c.name,
            changeType: c.changeType,
            oldDefinition: c.oldValue,
            newDefinition: c.newValue,
        }));
        const comparison: SchemaComparison = {
            sourceSchema: source.schema,
            targetSchema: target.schema,
            comparisonDate: new Date(),
            summary: summarize(tableChanges, viewChanges, procedureChanges),
            tableChanges,
            viewChanges,
            procedureChanges,
        };
        return { success: true, data: comparison };
    } catch (err) {
        return mapSqlError(err);
    }
}
