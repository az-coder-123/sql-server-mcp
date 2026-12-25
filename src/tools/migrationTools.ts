import { getPool } from '../config/database';
import {
    ColumnDefinition,
    ConstraintChange,
    IndexChange,
    MigrationScript,
    TableChange,
    ToolResult,
} from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier } from '../utils/sqlQuote';

/**
 * Generate migration scripts for schema changes
 * @param changes Array of table changes to generate migration scripts for
 * @param schema Schema name (default: dbo)
 */
export async function createMigrationScripts(
    changes: TableChange[],
    schema: string = 'dbo'
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();
        const migrationScripts: MigrationScript[] = [];

        for (const change of changes) {
            const { tableName, changeType, columnChanges, indexChanges, constraintChanges } = change;

            // Determine migration type
            const migrationType: 'create' | 'alter' | 'drop' | 'data' =
                changeType === 'added' ? 'create' : changeType === 'removed' ? 'drop' : 'alter';

            let upScript = '';
            let downScript = '';
            let description = '';
            let riskLevel: 'low' | 'medium' | 'high' = 'medium';
            let estimatedTime = 5; // minutes

            if (migrationType === 'create') {
                // Generate CREATE TABLE script
                const tableDefinition = await getTableDefinition(pool, schemaName, tableName);
                upScript = `-- Create table ${schemaName}.${tableName}\n${tableDefinition}`;
                downScript = `-- Drop table ${schemaName}.${tableName}\nDROP TABLE ${qualified(schemaName, tableName)};`;
                description = `Create table ${tableName}`;
                riskLevel = 'low';
                estimatedTime = 2;
            } else if (migrationType === 'drop') {
                // Generate DROP TABLE script
                upScript = `-- Drop table ${schemaName}.${tableName}\nDROP TABLE ${qualified(schemaName, tableName)};`;
                downScript = `-- Note: Down migration not available for drop operations\n-- Table structure would need to be recreated manually`;
                description = `Drop table ${tableName}`;
                riskLevel = 'high';
                estimatedTime = 1;
            } else if (migrationType === 'alter') {
                // Generate ALTER TABLE scripts for column, index, and constraint changes
                const alterScripts = generateAlterScripts(
                    schemaName,
                    tableName,
                    columnChanges,
                    indexChanges,
                    constraintChanges
                );
                upScript = alterScripts.up;
                downScript = alterScripts.down;
                description = `Alter table ${tableName} (${columnChanges.length} columns, ${indexChanges.length} indexes, ${constraintChanges.length} constraints)`;
                riskLevel = columnChanges.some((c) => c.changeType === 'removed') ||
                           indexChanges.length > 0 ||
                           constraintChanges.some((c) => c.changeType === 'removed')
                    ? 'high'
                    : 'medium';
                estimatedTime = 10 + columnChanges.length * 2;
            }

            migrationScripts.push({
                name: `m_${Date.now()}_${migrationType}_${tableName.toLowerCase()}`,
                description,
                type: migrationType,
                upScript,
                downScript,
                estimatedTime,
                riskLevel,
            });
        }

        return { success: true, data: migrationScripts };
    } catch (err) {
        return mapSqlError(err);
    }
}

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
async function getTableDefinition(pool: any, schema: string, table: string): Promise<string> {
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

function qualified(schema: string, name: string): string {
    return `${quoteIdentifier(schema)}.${quoteIdentifier(name)}`;
}

const LENGTH_TYPES = new Set(['char', 'varchar', 'nchar', 'nvarchar', 'binary', 'varbinary']);

/** "nvarchar" + maxLength 100 -> "nvarchar(100)"; -1 -> MAX. Without a length SQL Server assumes 1. */
function typeWithLength(def: ColumnDefinition): string {
    const hasLength = def.dataType.includes('(');
    if (hasLength || def.maxLength === null || !LENGTH_TYPES.has(def.dataType.trim().toLowerCase())) {
        return def.dataType;
    }
    return `${def.dataType}(${def.maxLength === -1 ? 'MAX' : def.maxLength})`;
}

/** Column type, nullability and optional default, e.g. "nvarchar(50) NOT NULL DEFAULT ('x')". */
function columnSpec(def: ColumnDefinition, withDefault: boolean): string {
    const nullable = def.isNullable ? 'NULL' : 'NOT NULL';
    const defaultValue = withDefault && def.defaultValue ? ` DEFAULT ${def.defaultValue}` : '';
    return `${typeWithLength(def)} ${nullable}${defaultValue}`;
}

function generateAlterScripts(
    schema: string,
    table: string,
    columnChanges: Array<{ columnName: string; changeType: string; oldDefinition?: ColumnDefinition; newDefinition?: ColumnDefinition }>,
    indexChanges: IndexChange[],
    constraintChanges: ConstraintChange[]
): { up: string; down: string } {
    const target = qualified(schema, table);
    const upStatements: string[] = [];
    // Down steps are collected in up order and reversed at the end, so a step that depends
    // on an earlier one (a constraint on a new column) is undone first.
    const downStatements: string[] = [];

    for (const { columnName, changeType, oldDefinition, newDefinition } of columnChanges) {
        const column = quoteIdentifier(columnName);
        if (changeType === 'added' && newDefinition) {
            upStatements.push(`ALTER TABLE ${target} ADD ${column} ${columnSpec(newDefinition, true)};`);
            downStatements.push(`ALTER TABLE ${target} DROP COLUMN ${column};`);
        } else if (changeType === 'removed') {
            upStatements.push(`ALTER TABLE ${target} DROP COLUMN ${column};`);
            if (oldDefinition) {
                downStatements.push(`ALTER TABLE ${target} ADD ${column} ${columnSpec(oldDefinition, true)};`);
            }
        } else if (changeType === 'modified' && oldDefinition && newDefinition) {
            // ALTER COLUMN cannot change a DEFAULT; defaults are separate constraints.
            upStatements.push(`ALTER TABLE ${target} ALTER COLUMN ${column} ${columnSpec(newDefinition, false)};`);
            downStatements.push(`ALTER TABLE ${target} ALTER COLUMN ${column} ${columnSpec(oldDefinition, false)};`);
        }
    }

    for (const idxChange of indexChanges) {
        const dropIndex = `DROP INDEX ${quoteIdentifier(idxChange.indexName)} ON ${target};`;
        if (idxChange.changeType === 'added' && idxChange.definition) {
            upStatements.push(idxChange.definition);
            downStatements.push(dropIndex);
        } else if (idxChange.changeType === 'removed') {
            upStatements.push(dropIndex);
            if (idxChange.definition) {
                downStatements.push(idxChange.definition);
            }
        }
    }

    for (const constChange of constraintChanges) {
        const dropConstraint = `ALTER TABLE ${target} DROP CONSTRAINT ${quoteIdentifier(constChange.constraintName)};`;
        const addConstraint = constChange.definition ? `ALTER TABLE ${target} ADD ${constChange.definition};` : undefined;
        if (constChange.changeType === 'added' && addConstraint) {
            upStatements.push(addConstraint);
            downStatements.push(dropConstraint);
        } else if (constChange.changeType === 'removed') {
            upStatements.push(dropConstraint);
            if (addConstraint) {
                downStatements.push(addConstraint);
            }
        } else if (constChange.changeType === 'modified') {
            upStatements.push(dropConstraint);
            if (addConstraint) {
                upStatements.push(addConstraint);
            }
            // The previous definition is not part of the input, so the revert is manual.
            downStatements.push(`-- Note: Modified constraint - recreate the previous definition manually\n-- ${dropConstraint}`);
        }
    }

    return {
        up: `-- Alter table ${schema}.${table}\n` + upStatements.join('\n'),
        down: `-- Revert alterations for ${schema}.${table}\n` + downStatements.reverse().join('\n'),
    };
}
