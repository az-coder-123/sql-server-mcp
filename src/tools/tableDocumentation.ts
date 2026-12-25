import { getPool } from '../config/database';
import { ColumnDocumentation, ForeignKeyDoc, TableDocumentation } from '../types';

type Pool = Awaited<ReturnType<typeof getPool>>;

/** A request with @schema and @table bound; every query below resolves the table with OBJECT_ID. */
const forTable = (pool: Pool, schema: string, table: string) => pool.request().input('schema', schema).input('table', table);

const OBJECT = `OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))`;

async function readColumns(pool: Pool, schema: string, table: string): Promise<ColumnDocumentation[]> {
    const result = await forTable(pool, schema, table).query<{
        column: string;
        type: string;
        maxLength: number;
        isNullable: boolean;
        isPrimaryKey: boolean;
        isForeignKey: boolean;
        defaultValue: string | null;
        description: string | null;
    }>(`
        SELECT
            c.name AS [column],
            UPPER(t.name) +
            CASE
                WHEN t.name IN ('varchar', 'char', 'binary', 'varbinary') THEN '(' +
                    CASE WHEN c.max_length = -1 THEN 'MAX' ELSE CAST(c.max_length AS VARCHAR(10)) END + ')'
                WHEN t.name IN ('nvarchar', 'nchar') THEN '(' +
                    CASE WHEN c.max_length = -1 THEN 'MAX' ELSE CAST(c.max_length / 2 AS VARCHAR(10)) END + ')'
                WHEN t.name IN ('decimal', 'numeric') THEN '(' + CAST(c.precision AS VARCHAR(10)) + ',' + CAST(c.scale AS VARCHAR(10)) + ')'
                WHEN t.name IN ('datetime2', 'datetimeoffset', 'time') THEN '(' + CAST(c.scale AS VARCHAR(10)) + ')'
                ELSE ''
            END AS type,
            CASE WHEN c.max_length = -1 THEN -1
                 WHEN t.name IN ('nvarchar', 'nchar') THEN c.max_length / 2
                 ELSE c.max_length END AS maxLength,
            c.is_nullable AS isNullable,
            CAST(CASE WHEN EXISTS (
                SELECT 1 FROM sys.indexes i
                INNER JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
                WHERE i.object_id = c.object_id AND i.is_primary_key = 1 AND ic.column_id = c.column_id
            ) THEN 1 ELSE 0 END AS BIT) AS isPrimaryKey,
            CAST(CASE WHEN EXISTS (
                SELECT 1 FROM sys.foreign_key_columns fkc
                WHERE fkc.parent_object_id = c.object_id AND fkc.parent_column_id = c.column_id
            ) THEN 1 ELSE 0 END AS BIT) AS isForeignKey,
            dc.definition AS defaultValue,
            CAST(ep.value AS NVARCHAR(4000)) AS description
        FROM sys.columns c
        INNER JOIN sys.types t ON c.user_type_id = t.user_type_id
        LEFT JOIN sys.default_constraints dc ON c.default_object_id = dc.object_id
        LEFT JOIN sys.extended_properties ep
            ON ep.class = 1 AND ep.major_id = c.object_id AND ep.minor_id = c.column_id AND ep.name = 'MS_Description'
        WHERE c.object_id = ${OBJECT}
        ORDER BY c.column_id
    `);
    // mssql returns bit columns as booleans; Boolean() also accepts 0/1.
    return result.recordset.map((r) => ({
        name: r.column,
        dataType: r.type,
        maxLength: r.maxLength === -1 ? null : r.maxLength,
        isNullable: Boolean(r.isNullable),
        isPrimaryKey: Boolean(r.isPrimaryKey),
        isForeignKey: Boolean(r.isForeignKey),
        defaultValue: r.defaultValue,
        ...(r.description ? { description: r.description } : {}),
    }));
}

async function readNames(pool: Pool, schema: string, table: string, sql: string): Promise<string[]> {
    const result = await forTable(pool, schema, table).query<{ name: string }>(sql);
    return result.recordset.map((r) => r.name);
}

async function readForeignKeys(pool: Pool, schema: string, table: string): Promise<ForeignKeyDoc[]> {
    const result = await forTable(pool, schema, table).query<{
        fk_name: string;
        fk_col: string;
        ref_schema: string;
        ref_table: string;
        ref_col: string;
    }>(`
        SELECT
            fk.name AS fk_name,
            COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS fk_col,
            OBJECT_SCHEMA_NAME(fkc.referenced_object_id) AS ref_schema,
            OBJECT_NAME(fkc.referenced_object_id) AS ref_table,
            COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) AS ref_col
        FROM sys.foreign_keys fk
        INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
        WHERE fkc.parent_object_id = ${OBJECT}
        ORDER BY fk.name, fkc.constraint_column_id
    `);
    return result.recordset.map((r) => ({
        constraintName: r.fk_name,
        column: r.fk_col,
        referencedSchema: r.ref_schema,
        referencedTable: r.ref_table,
        referencedColumn: r.ref_col,
    }));
}

/** Description, row estimate and last modification date from the catalog. */
async function readSummary(pool: Pool, schema: string, table: string) {
    const result = await forTable(pool, schema, table).query<{ description: string | null; rowEstimate: number | null; lastModified: Date }>(`
        SELECT
            (SELECT CAST(value AS NVARCHAR(4000)) FROM sys.extended_properties
             WHERE class = 1 AND major_id = t.object_id AND minor_id = 0 AND name = 'MS_Description') AS description,
            (SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id = t.object_id AND p.index_id IN (0, 1)) AS rowEstimate,
            t.modify_date AS lastModified
        FROM sys.tables t
        WHERE t.object_id = ${OBJECT}
    `);
    return result.recordset[0];
}

/** Documentation for one table: columns with PK/FK flags, indexes, constraints and foreign keys. */
export async function documentTable(pool: Pool, schema: string, table: string): Promise<TableDocumentation> {
    const summary = await readSummary(pool, schema, table);
    return {
        schema,
        tableName: table,
        description: summary?.description || `Table ${schema}.${table}`,
        columns: await readColumns(pool, schema, table),
        indexes: await readNames(pool, schema, table, `
            SELECT i.name AS name FROM sys.indexes i
            WHERE i.object_id = ${OBJECT} AND i.type <> 0
            ORDER BY i.name`),
        constraints: await readNames(pool, schema, table, `
            SELECT o.name AS name FROM sys.objects o
            WHERE o.parent_object_id = ${OBJECT} AND o.type IN ('PK', 'UQ', 'C', 'D')
            ORDER BY o.name`),
        foreignKeys: await readForeignKeys(pool, schema, table),
        rowEstimate: Number(summary?.rowEstimate ?? 0),
        lastModified: summary?.lastModified ?? new Date(),
    };
}
