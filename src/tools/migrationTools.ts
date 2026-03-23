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
                downScript = `-- Drop table ${schemaName}.${tableName}\nDROP TABLE [${schemaName}].[${tableName}];`;
                description = `Create table ${tableName}`;
                riskLevel = 'low';
                estimatedTime = 2;
            } else if (migrationType === 'drop') {
                // Generate DROP TABLE script
                upScript = `-- Drop table ${schemaName}.${tableName}\nDROP TABLE [${schemaName}].[${tableName}];`;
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

async function getTableDefinition(pool: any, schema: string, table: string): Promise<string> {
    // Get columns
    const columnsResult = await pool
        .request()
        .input('schema', schema)
        .input('table', table)
        .query(`
        SELECT
            c.name AS column_name,
            UPPER(t.name) +
                CASE 
                    WHEN t.name IN ('varchar', 'char', 'nvarchar', 'nchar') THEN '(' + 
                        CASE WHEN c.max_length = -1 THEN 'MAX' ELSE CAST(c.max_length AS VARCHAR(10)) END + ')'
                    WHEN t.name IN ('decimal', 'numeric') THEN '(' + CAST(c.precision AS VARCHAR(10)) + ',' + CAST(c.scale AS VARCHAR(10)) + ')'
                    WHEN t.name IN ('float', 'real') THEN '(' + CAST(c.precision AS VARCHAR(10)) + ')'
                    WHEN t.name IN ('datetime2', 'datetimeoffset', 'time') THEN '(' + CAST(c.scale AS VARCHAR(10)) + ')'
                    ELSE ''
                END AS data_type,
            c.is_nullable,
            dc.definition AS default_value,
            ic.index_id AS is_primary_key
        FROM sys.columns c
        INNER JOIN sys.types t ON c.user_type_id = t.user_type_id
        LEFT JOIN sys.default_constraints dc ON c.default_object_id = dc.object_id
        LEFT JOIN sys.indexes i ON i.object_id = c.object_id AND i.is_primary_key = 1
        LEFT JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id AND ic.column_id = c.column_id
        WHERE c.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
        ORDER BY c.column_id
    `);

    let columnsSql = columnsResult.recordset
        .map(
            (col: {
                column_name: string;
                data_type: string;
                is_nullable: number;
                default_value: string | null;
                is_primary_key: number | null;
            }) => {
                let sql = `    [${col.column_name}] ${col.data_type}`;
                if (col.is_nullable === 0) {
                    sql += ' NOT NULL';
                } else {
                    sql += ' NULL';
                }
                if (col.default_value) {
                    sql += ` CONSTRAINT [DF_${table}_${col.column_name}] DEFAULT ${col.default_value}`;
                }
                if (col.is_primary_key) {
                    sql += ' PRIMARY KEY';
                }
                return sql;
            }
        )
        .join(',\n');

    // Get foreign keys
    const fksResult = await pool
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
        ORDER BY fk.name
    `);

    const fksSql = fksResult.recordset.map(
        (fk: {
            fk_name: string;
            fk_col: string;
            ref_schema: string;
            ref_table: string;
            ref_col: string;
        }) =>
            `    CONSTRAINT [${fk.fk_name}] FOREIGN KEY ([${fk.fk_col}]) REFERENCES [${fk.ref_schema}].[${fk.ref_table}] ([${fk.ref_col}])`
    );

    if (fksSql.length > 0) {
        columnsSql += ',\n' + fksSql.join(',\n');
    }

    return `CREATE TABLE [${schema}].[${table}] (\n${columnsSql}\n);`;
}

function generateAlterScripts(
    schema: string,
    table: string,
    columnChanges: Array<{ columnName: string; changeType: string; oldDefinition?: ColumnDefinition; newDefinition?: ColumnDefinition }>,
    indexChanges: IndexChange[],
    constraintChanges: ConstraintChange[]
): { up: string; down: string } {
    let upStatements: string[] = [];
    let downStatements: string[] = [];

    // Column changes
    for (const colChange of columnChanges) {
        const { columnName, changeType, oldDefinition, newDefinition } = colChange;

        if (changeType === 'added' && newDefinition) {
            const nullable = newDefinition.isNullable ? 'NULL' : 'NOT NULL';
            const defaultValue = newDefinition.defaultValue ? ` DEFAULT ${newDefinition.defaultValue}` : '';
            upStatements.push(
                `ALTER TABLE [${schema}].[${table}] ADD [${columnName}] ${newDefinition.dataType}${nullable}${defaultValue};`
            );
            downStatements.push(
                `ALTER TABLE [${schema}].[${table}] DROP COLUMN [${columnName}];`
            );
        } else if (changeType === 'removed') {
            upStatements.push(
                `ALTER TABLE [${schema}].[${table}] DROP COLUMN [${columnName}];`
            );
            if (oldDefinition) {
                const nullable = oldDefinition.isNullable ? 'NULL' : 'NOT NULL';
                const defaultValue = oldDefinition.defaultValue ? ` DEFAULT ${oldDefinition.defaultValue}` : '';
                downStatements.push(
                    `ALTER TABLE [${schema}].[${table}] ADD [${columnName}] ${oldDefinition.dataType}${nullable}${defaultValue};`
                );
            }
        } else if (changeType === 'modified' && oldDefinition && newDefinition) {
            const nullable = newDefinition.isNullable ? 'NULL' : 'NOT NULL';
            const defaultValue = newDefinition.defaultValue ? ` DEFAULT ${newDefinition.defaultValue}` : '';
            upStatements.push(
                `ALTER TABLE [${schema}].[${table}] ALTER COLUMN [${columnName}] ${newDefinition.dataType}${nullable};`
            );
            const oldNullable = oldDefinition.isNullable ? 'NULL' : 'NOT NULL';
            const oldDefaultValue = oldDefinition.defaultValue ? ` DEFAULT ${oldDefinition.defaultValue}` : '';
            downStatements.push(
                `ALTER TABLE [${schema}].[${table}] ALTER COLUMN [${columnName}] ${oldDefinition.dataType}${oldNullable};`
            );
        }
    }

    // Index changes
    for (const idxChange of indexChanges) {
        if (idxChange.changeType === 'added' && idxChange.definition) {
            upStatements.push(idxChange.definition);
            downStatements.push(`DROP INDEX [${idxChange.indexName}] ON [${schema}].[${table}];`);
        } else if (idxChange.changeType === 'removed') {
            upStatements.push(`DROP INDEX [${idxChange.indexName}] ON [${schema}].[${table}];`);
            if (idxChange.definition) {
                downStatements.push(idxChange.definition);
            }
        }
    }

    // Constraint changes
    for (const constChange of constraintChanges) {
        if (constChange.changeType === 'added' && constChange.definition) {
            upStatements.push(
                `ALTER TABLE [${schema}].[${table}] ADD ${constChange.definition};`
            );
            downStatements.push(
                `ALTER TABLE [${schema}].[${table}] DROP CONSTRAINT [${constChange.constraintName}];`
            );
        } else if (constChange.changeType === 'removed') {
            upStatements.push(
                `ALTER TABLE [${schema}].[${table}] DROP CONSTRAINT [${constChange.constraintName}];`
            );
            if (constChange.definition) {
                downStatements.push(
                    `ALTER TABLE [${schema}].[${table}] ADD ${constChange.definition};`
                );
            }
        } else if (constChange.changeType === 'modified') {
            upStatements.push(
                `ALTER TABLE [${schema}].[${table}] DROP CONSTRAINT [${constChange.constraintName}];`
            );
            if (constChange.definition) {
                upStatements.push(
                    `ALTER TABLE [${schema}].[${table}] ADD ${constChange.definition};`
                );
            }
            // For down migration, we'd need the old definition
            downStatements.push(
                `-- Note: Modified constraint - manual recreation may be needed\n-- ALTER TABLE [${schema}].[${table}] DROP CONSTRAINT [${constChange.constraintName}];`
            );
        }
    }

    return {
        up: `-- Alter table ${schema}.${table}\n` + upStatements.join('\n'),
        down: `-- Revert alterations for ${schema}.${table}\n` + downStatements.join('\n'),
    };
}