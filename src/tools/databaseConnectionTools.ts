import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier } from '../utils/sqlQuote';

/**
 * Check active connections to a database
 */
export async function checkDatabaseConnections(
    databaseName?: string
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        let query = `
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
                AND s.session_id <> @@SPID
        `;

        if (databaseName) {
            query += ` AND DB_NAME(s.database_id) = @dbName`;
        }

        query += ` ORDER BY s.database_id, s.session_id`;

        const request = pool.request();
        if (databaseName) {
            request.input('dbName', databaseName);
        }

        const result = await request.query(query);

        // Group by database
        const connectionsByDb: Record<string, {
            sessionId: number;
            loginName: string;
            hostName: string;
            programName: string;
            status: string;
            cpuTimeMs: number;
            memoryUsageKB: number;
            lastRequestStart: Date;
        }[]> = {};

        for (const row of result.recordset) {
            const dbName = row.databaseName;
            if (!connectionsByDb[dbName]) {
                connectionsByDb[dbName] = [];
            }
            connectionsByDb[dbName].push({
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

        const totalConnections = result.recordset.length;

        return {
            success: true,
            data: {
                databaseFilter: databaseName || 'All databases',
                totalConnections,
                connectionsByDatabase: connectionsByDb,
                connections: result.recordset,
                summary: Object.entries(connectionsByDb).map(([db, conns]) => ({
                    database: db,
                    connectionCount: conns.length,
                })),
            },
        };
    } catch (err) {
        return mapSqlError(err, 'Query active connections');
    }
}

/**
 * Disconnect all users from a database by setting it to SINGLE_USER mode
 */
export async function disconnectDatabaseUsers(
    databaseName: string,
    mode: 'SINGLE_USER' | 'RESTRICTED_USER' | 'MULTI_USER' = 'SINGLE_USER',
    rollbackImmediate: boolean = true
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        // Validate database exists
        const dbCheck = await pool
            .request()
            .input('dbName', databaseName)
            .query('SELECT name, state_desc FROM sys.databases WHERE name = @dbName');

        if (dbCheck.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'DATABASE_NOT_FOUND',
                    message: `Database '${databaseName}' does not exist.`,
                    suggestion: 'Check the database name or use list_databases to see available databases.',
                },
            };
        }

        const dbState = dbCheck.recordset[0].state_desc;
        if (dbState !== 'ONLINE') {
            return {
                success: false,
                error: {
                    errorCode: 'DATABASE_NOT_ONLINE',
                    message: `Database '${databaseName}' is in '${dbState}' state. Cannot change access mode.`,
                    suggestion: 'Database must be ONLINE to change user access mode.',
                },
            };
        }

        // Get current connections before disconnecting
        const currentConnections = await pool
            .request()
            .input('dbName', databaseName)
            .query(`
                SELECT COUNT(*) as connectionCount
                FROM sys.dm_exec_sessions
                WHERE DB_NAME(database_id) = @dbName
                    AND session_id <> @@SPID
            `);

        const connectionCount = currentConnections.recordset[0].connectionCount;

        // Build ALTER DATABASE command
        let alterCommand = `ALTER DATABASE ${quoteIdentifier(databaseName)} SET ${mode}`;
        if (mode === 'SINGLE_USER' && rollbackImmediate) {
            alterCommand += ' WITH ROLLBACK IMMEDIATE';
        }

        // Execute
        await pool.request().query(alterCommand);

        return {
            success: true,
            data: {
                database: databaseName,
                previousMode: 'MULTI_USER',
                newMode: mode,
                connectionsTerminated: connectionCount,
                rollbackImmediate,
                message: mode === 'MULTI_USER'
                    ? `Database '${databaseName}' set to MULTI_USER mode.`
                    : `Disconnected ${connectionCount} user(s) from '${databaseName}' and set to ${mode} mode.`,
            },
        };
    } catch (err) {
        return mapSqlError(err, `ALTER DATABASE [${databaseName}] SET ${mode}`); // message only, never executed
    }
}

/**
 * Kill specific sessions connected to a database
 */
export async function killDatabaseSessions(
    databaseName: string,
    sessionIds?: number[]
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        // Get sessions to kill
        let getSessionsQuery = `
            SELECT 
                session_id AS sessionId,
                login_name AS loginName,
                host_name AS hostName,
                program_name AS programName,
                status
            FROM sys.dm_exec_sessions
            WHERE DB_NAME(database_id) = @dbName
                AND session_id <> @@SPID
        `;

        if (sessionIds && sessionIds.length > 0) {
            const placeholders = sessionIds.map((_, i) => `@session${i}`).join(',');
            getSessionsQuery += ` AND session_id IN (${placeholders})`;
        }

        const request = pool.request().input('dbName', databaseName);
        if (sessionIds) {
            sessionIds.forEach((id, i) => {
                request.input(`session${i}`, id);
            });
        }

        const sessionsResult = await request.query(getSessionsQuery);

        if (sessionsResult.recordset.length === 0) {
            return {
                success: true,
                data: {
                    database: databaseName,
                    sessionsKilled: 0,
                    message: `No active sessions found for database '${databaseName}'.`,
                },
            };
        }

        // Kill each session
        const killedSessions: {
            sessionId: number;
            loginName: string;
            hostName: string;
            programName: string;
        }[] = [];

        const errors: {
            sessionId: number;
            error: string;
        }[] = [];

        for (const session of sessionsResult.recordset) {
            try {
                await pool.request().query(`KILL ${session.sessionId}`);
                killedSessions.push({
                    sessionId: session.sessionId,
                    loginName: session.loginName,
                    hostName: session.hostName,
                    programName: session.programName,
                });
            } catch (killErr) {
                errors.push({
                    sessionId: session.sessionId,
                    error: killErr instanceof Error ? killErr.message : String(killErr),
                });
            }
        }

        if (errors.length > 0) {
            return {
                success: false,
                error: {
                    errorCode: 'PARTIAL_KILL_FAILURE',
                    message: `Killed ${killedSessions.length} session(s), but ${errors.length} failed. Killed: ${JSON.stringify(killedSessions)}, Errors: ${JSON.stringify(errors)}`,
                    suggestion: 'Some sessions could not be killed. Check if they have active transactions.',
                },
            };
        }

        return {
            success: true,
            data: {
                database: databaseName,
                sessionsKilled: killedSessions.length,
                killedSessions,
                message: `Killed ${killedSessions.length} session(s) on database '${databaseName}'.`,
            },
        };
    } catch (err) {
        return mapSqlError(err, 'Kill database sessions');
    }
}