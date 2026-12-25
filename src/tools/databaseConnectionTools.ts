import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier } from '../utils/sqlQuote';
import { toolError } from '../utils/toolResult';

const connectionsSql = (byDatabase: boolean) => `
    SELECT
        s.session_id AS sessionId,
        s.login_name AS loginName,
        s.host_name AS hostName,
        s.program_name AS programName,
        DB_NAME(s.database_id) AS databaseName,
        s.status AS status,
        s.cpu_time AS cpuTimeMs,
        s.memory_usage AS memoryUsageKB,
        s.reads AS reads,
        s.writes AS writes,
        s.login_time AS loginTime,
        s.last_request_start_time AS lastRequestStart
    FROM sys.dm_exec_sessions s
    WHERE s.database_id > 0
        AND s.session_id <> @@SPID${byDatabase ? '\n        AND DB_NAME(s.database_id) = @dbName' : ''}
    ORDER BY s.database_id, s.session_id`;

interface ConnectionRow {
    sessionId: number;
    loginName: string;
    hostName: string;
    programName: string;
    databaseName: string;
    status: string;
    cpuTimeMs: number;
    memoryUsageKB: number;
    lastRequestStart: Date;
}

function groupByDatabase(rows: ConnectionRow[]) {
    const byDatabase: Record<string, Omit<ConnectionRow, 'databaseName'>[]> = {};
    for (const row of rows) {
        (byDatabase[row.databaseName] ??= []).push({
            sessionId: row.sessionId,
            loginName: row.loginName,
            hostName: row.hostName,
            programName: row.programName,
            status: row.status,
            cpuTimeMs: row.cpuTimeMs,
            memoryUsageKB: row.memoryUsageKB,
            lastRequestStart: row.lastRequestStart,
        });
    }
    return byDatabase;
}

/**
 * Check active connections to a database
 */
export async function checkDatabaseConnections(databaseName?: string): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const request = pool.request();
        if (databaseName) {
            request.input('dbName', databaseName);
        }
        const rows = (await request.query<ConnectionRow>(connectionsSql(Boolean(databaseName)))).recordset;
        const byDatabase = groupByDatabase(rows);
        return {
            success: true,
            data: {
                databaseFilter: databaseName || 'All databases',
                totalConnections: rows.length,
                connectionsByDatabase: byDatabase,
                connections: rows,
                summary: Object.entries(byDatabase).map(([database, sessions]) => ({ database, connectionCount: sessions.length })),
            },
        };
    } catch (err) {
        return mapSqlError(err, 'Query active connections');
    }
}

const DATABASE_SQL = 'SELECT name, state_desc, user_access_desc FROM sys.databases WHERE name = @dbName';

const CONNECTION_COUNT_SQL = `
    SELECT COUNT(*) AS connectionCount
    FROM sys.dm_exec_sessions
    WHERE DB_NAME(database_id) = @dbName
        AND session_id <> @@SPID`;

type AccessMode = 'SINGLE_USER' | 'RESTRICTED_USER' | 'MULTI_USER';

/**
 * Disconnect all users from a database by setting it to SINGLE_USER mode
 */
export async function disconnectDatabaseUsers(
    databaseName: string,
    mode: AccessMode = 'SINGLE_USER',
    rollbackImmediate: boolean = true
): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const found = await pool.request().input('dbName', databaseName).query(DATABASE_SQL);
        if (found.recordset.length === 0) {
            return toolError('DATABASE_NOT_FOUND', `Database '${databaseName}' does not exist.`, 'Check the database name or use list_databases to see available databases.');
        }
        const { state_desc: state, user_access_desc: previousMode } = found.recordset[0];
        if (state !== 'ONLINE') {
            return toolError('DATABASE_NOT_ONLINE', `Database '${databaseName}' is in '${state}' state. Cannot change access mode.`, 'Database must be ONLINE to change user access mode.');
        }

        const connections = await pool.request().input('dbName', databaseName).query(CONNECTION_COUNT_SQL);
        const connectionCount = connections.recordset[0].connectionCount;
        const rollback = mode === 'SINGLE_USER' && rollbackImmediate ? ' WITH ROLLBACK IMMEDIATE' : '';
        await pool.request().query(`ALTER DATABASE ${quoteIdentifier(databaseName)} SET ${mode}${rollback}`);

        return {
            success: true,
            data: {
                database: databaseName,
                previousMode,
                newMode: mode,
                connectionsTerminated: connectionCount,
                rollbackImmediate,
                message:
                    mode === 'MULTI_USER'
                        ? `Database '${databaseName}' set to MULTI_USER mode.`
                        : `Disconnected ${connectionCount} user(s) from '${databaseName}' and set to ${mode} mode.`,
            },
        };
    } catch (err) {
        return mapSqlError(err, `ALTER DATABASE [${databaseName}] SET ${mode}`); // message only, never executed
    }
}
