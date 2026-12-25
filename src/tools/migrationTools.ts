import { getPool } from '../config/database';
import { MigrationScript, TableChange, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { generateAlterScripts, qualified } from './alterScripts';
import { getTableDefinition } from './tableDefinition';

type Pool = Awaited<ReturnType<typeof getPool>>;
type ScriptBody = Pick<MigrationScript, 'description' | 'upScript' | 'downScript' | 'riskLevel' | 'estimatedTime'>;

async function createScript(pool: Pool, schema: string, table: string): Promise<ScriptBody> {
    const definition = await getTableDefinition(pool, schema, table);
    return {
        description: `Create table ${table}`,
        upScript: `-- Create table ${schema}.${table}\n${definition}`,
        downScript: `-- Drop table ${schema}.${table}\nDROP TABLE ${qualified(schema, table)};`,
        riskLevel: 'low',
        estimatedTime: 2,
    };
}

function dropScript(schema: string, table: string): ScriptBody {
    return {
        description: `Drop table ${table}`,
        upScript: `-- Drop table ${schema}.${table}\nDROP TABLE ${qualified(schema, table)};`,
        downScript: '-- Note: Down migration not available for drop operations\n-- Table structure would need to be recreated manually',
        riskLevel: 'high',
        estimatedTime: 1,
    };
}

/** Removing a column or constraint, or any index change, is high risk. */
function alterScript(schema: string, change: TableChange): ScriptBody {
    const { tableName, columnChanges, indexChanges, constraintChanges } = change;
    const scripts = generateAlterScripts(schema, tableName, columnChanges, indexChanges, constraintChanges);
    const risky =
        columnChanges.some((c) => c.changeType === 'removed') ||
        indexChanges.length > 0 ||
        constraintChanges.some((c) => c.changeType === 'removed');
    return {
        description: `Alter table ${tableName} (${columnChanges.length} columns, ${indexChanges.length} indexes, ${constraintChanges.length} constraints)`,
        upScript: scripts.up,
        downScript: scripts.down,
        riskLevel: risky ? 'high' : 'medium',
        estimatedTime: 10 + columnChanges.length * 2,
    };
}

/**
 * Generate migration scripts for schema changes
 * @param changes Array of table changes to generate migration scripts for
 * @param schema Schema name (default: dbo)
 */
export async function createMigrationScripts(changes: TableChange[], schema: string = 'dbo'): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();
        const migrationScripts: MigrationScript[] = [];
        for (const change of changes) {
            const type = change.changeType === 'added' ? 'create' : change.changeType === 'removed' ? 'drop' : 'alter';
            const body =
                type === 'create'
                    ? await createScript(pool, schemaName, change.tableName)
                    : type === 'drop'
                      ? dropScript(schemaName, change.tableName)
                      : alterScript(schemaName, change);
            migrationScripts.push({ name: `m_${Date.now()}_${type}_${change.tableName.toLowerCase()}`, type, ...body });
        }
        return { success: true, data: migrationScripts };
    } catch (err) {
        return mapSqlError(err);
    }
}
