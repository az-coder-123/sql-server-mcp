import { getPool } from '../config/database';
import { ColumnDefinition, ConstraintChange, IndexChange, MigrationScript, TableChange, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier } from '../utils/sqlQuote';
import { getTableDefinition } from './tableDefinition';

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

export function qualified(schema: string, name: string): string {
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
