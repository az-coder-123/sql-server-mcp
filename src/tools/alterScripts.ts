import { ColumnDefinition, ConstraintChange, IndexChange } from '../types';
import { quoteIdentifier } from '../utils/sqlQuote';

export function qualified(schema: string, name: string): string {
    return `${quoteIdentifier(schema)}.${quoteIdentifier(name)}`;
}

export interface ColumnChangeInput {
    columnName: string;
    changeType: string;
    oldDefinition?: ColumnDefinition;
    newDefinition?: ColumnDefinition;
}

/**
 * Up and down statements. Down steps are collected in up order and reversed at the end,
 * so a step that depends on an earlier one (a constraint on a new column) is undone first.
 */
interface Steps {
    up: string[];
    down: string[];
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

function columnSteps(target: string, changes: ColumnChangeInput[], steps: Steps): void {
    for (const { columnName, changeType, oldDefinition, newDefinition } of changes) {
        const column = quoteIdentifier(columnName);
        if (changeType === 'added' && newDefinition) {
            steps.up.push(`ALTER TABLE ${target} ADD ${column} ${columnSpec(newDefinition, true)};`);
            steps.down.push(`ALTER TABLE ${target} DROP COLUMN ${column};`);
        } else if (changeType === 'removed') {
            steps.up.push(`ALTER TABLE ${target} DROP COLUMN ${column};`);
            if (oldDefinition) steps.down.push(`ALTER TABLE ${target} ADD ${column} ${columnSpec(oldDefinition, true)};`);
        } else if (changeType === 'modified' && oldDefinition && newDefinition) {
            // ALTER COLUMN cannot change a DEFAULT; defaults are separate constraints.
            steps.up.push(`ALTER TABLE ${target} ALTER COLUMN ${column} ${columnSpec(newDefinition, false)};`);
            steps.down.push(`ALTER TABLE ${target} ALTER COLUMN ${column} ${columnSpec(oldDefinition, false)};`);
        }
    }
}

function indexSteps(target: string, changes: IndexChange[], steps: Steps): void {
    for (const change of changes) {
        const dropIndex = `DROP INDEX ${quoteIdentifier(change.indexName)} ON ${target};`;
        if (change.changeType === 'added' && change.definition) {
            steps.up.push(change.definition);
            steps.down.push(dropIndex);
        } else if (change.changeType === 'removed') {
            steps.up.push(dropIndex);
            if (change.definition) steps.down.push(change.definition);
        }
    }
}

function constraintSteps(target: string, changes: ConstraintChange[], steps: Steps): void {
    for (const change of changes) {
        const dropConstraint = `ALTER TABLE ${target} DROP CONSTRAINT ${quoteIdentifier(change.constraintName)};`;
        const addConstraint = change.definition ? `ALTER TABLE ${target} ADD ${change.definition};` : undefined;
        if (change.changeType === 'added' && addConstraint) {
            steps.up.push(addConstraint);
            steps.down.push(dropConstraint);
        } else if (change.changeType === 'removed') {
            steps.up.push(dropConstraint);
            if (addConstraint) steps.down.push(addConstraint);
        } else if (change.changeType === 'modified') {
            steps.up.push(dropConstraint);
            if (addConstraint) steps.up.push(addConstraint);
            // The previous definition is not part of the input, so the revert is manual.
            steps.down.push(`-- Note: Modified constraint - recreate the previous definition manually\n-- ${dropConstraint}`);
        }
    }
}

export function generateAlterScripts(
    schema: string,
    table: string,
    columnChanges: ColumnChangeInput[],
    indexChanges: IndexChange[],
    constraintChanges: ConstraintChange[]
): { up: string; down: string } {
    const target = qualified(schema, table);
    const steps: Steps = { up: [], down: [] };
    columnSteps(target, columnChanges, steps);
    indexSteps(target, indexChanges, steps);
    constraintSteps(target, constraintChanges, steps);
    return {
        up: `-- Alter table ${schema}.${table}\n` + steps.up.join('\n'),
        down: `-- Revert alterations for ${schema}.${table}\n` + steps.down.reverse().join('\n'),
    };
}
