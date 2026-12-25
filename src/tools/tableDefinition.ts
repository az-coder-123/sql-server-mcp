import { quoteIdentifier } from '../utils/sqlQuote';
import { qualified } from './migrationTools';

interface DefinitionColumn {
    column_name: string;
    data_type: string;
    is_nullable: boolean;
    default_value: string | null;
    pk_name: string | null;
    identity_spec: string | null;
}

interface DefinitionForeignKey {
    fk_name: string;
    fk_col: string;
    ref_schema: string;
    ref_table: string;
    ref_col: string;
}

/** CREATE TABLE for the live table: columns, IDENTITY, defaults, one table-level PK and grouped FKs. */
export async function getTableDefinition(pool: any, schema: string, table: string): Promise<string> {
    const columnsResult: { recordset: DefinitionColumn[] } = await pool
        .request()
        .input('schema', schema)
        .input('table', table)
        .query(`
        SELECT
            c.name AS column_name,
            UPPER(t.name) +
                CASE
                    WHEN t.name IN ('varchar', 'char', 'varbinary', 'binary') THEN '(' +
                        CASE WHEN c.max_length = -1 THEN 'MAX' ELSE CAST(c.max_length AS VARCHAR(10)) END + ')'
                    -- max_length is in bytes; nvarchar/nchar store 2 bytes per character
                    WHEN t.name IN ('nvarchar', 'nchar') THEN '(' +
                        CASE WHEN c.max_length = -1 THEN 'MAX' ELSE CAST(c.max_length / 2 AS VARCHAR(10)) END + ')'
                    WHEN t.name IN ('decimal', 'numeric') THEN '(' + CAST(c.precision AS VARCHAR(10)) + ',' + CAST(c.scale AS VARCHAR(10)) + ')'
                    WHEN t.name IN ('float', 'real') THEN '(' + CAST(c.precision AS VARCHAR(10)) + ')'
                    WHEN t.name IN ('datetime2', 'datetimeoffset', 'time') THEN '(' + CAST(c.scale AS VARCHAR(10)) + ')'
                    ELSE ''
                END AS data_type,
            c.is_nullable,
            dc.definition AS default_value,
            CASE WHEN ic.column_id IS NOT NULL THEN i.name END AS pk_name,
            CASE WHEN idc.column_id IS NOT NULL
                 THEN 'IDENTITY(' + CAST(idc.seed_value AS VARCHAR(40)) + ',' + CAST(idc.increment_value AS VARCHAR(40)) + ')'
            END AS identity_spec
        FROM sys.columns c
        INNER JOIN sys.types t ON c.user_type_id = t.user_type_id
        LEFT JOIN sys.default_constraints dc ON c.default_object_id = dc.object_id
        LEFT JOIN sys.identity_columns idc ON idc.object_id = c.object_id AND idc.column_id = c.column_id
        LEFT JOIN sys.indexes i ON i.object_id = c.object_id AND i.is_primary_key = 1
        LEFT JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id AND ic.column_id = c.column_id
        WHERE c.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
        ORDER BY c.column_id
    `);

    const fksResult: { recordset: DefinitionForeignKey[] } = await pool
        .request()
        .input('schema', schema)
        .input('table', table)
        .query(`
        SELECT
            fk.name AS fk_name,
            COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS fk_col,
            OBJECT_SCHEMA_NAME(fkc.referenced_object_id) AS ref_schema,
            OBJECT_NAME(fkc.referenced_object_id) AS ref_table,
            COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) AS ref_col
        FROM sys.foreign_keys fk
        INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
        WHERE fkc.parent_object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
        ORDER BY fk.name, fkc.constraint_column_id
    `);

    // mssql returns bit columns as booleans.
    const lines = columnsResult.recordset.map((col) => {
        const parts = [quoteIdentifier(col.column_name), col.data_type];
        if (col.identity_spec) {
            parts.push(col.identity_spec);
        }
        parts.push(col.is_nullable ? 'NULL' : 'NOT NULL');
        if (col.default_value) {
            parts.push(`CONSTRAINT ${quoteIdentifier(`DF_${table}_${col.column_name}`)} DEFAULT ${col.default_value}`);
        }
        return `    ${parts.join(' ')}`;
    });

    const pkColumns = columnsResult.recordset.filter((col) => col.pk_name);
    if (pkColumns.length > 0) {
        const keys = pkColumns.map((col) => quoteIdentifier(col.column_name)).join(', ');
        lines.push(`    CONSTRAINT ${quoteIdentifier(pkColumns[0].pk_name!)} PRIMARY KEY (${keys})`);
    }

    const foreignKeys = new Map<string, DefinitionForeignKey[]>();
    for (const fk of fksResult.recordset) {
        foreignKeys.set(fk.fk_name, [...(foreignKeys.get(fk.fk_name) ?? []), fk]);
    }
    for (const [name, cols] of foreignKeys) {
        const own = cols.map((c) => quoteIdentifier(c.fk_col)).join(', ');
        const referenced = cols.map((c) => quoteIdentifier(c.ref_col)).join(', ');
        lines.push(`    CONSTRAINT ${quoteIdentifier(name)} FOREIGN KEY (${own}) REFERENCES ${qualified(cols[0].ref_schema, cols[0].ref_table)} (${referenced})`);
    }

    return `CREATE TABLE ${qualified(schema, table)} (\n${lines.join(',\n')}\n);`;
}
