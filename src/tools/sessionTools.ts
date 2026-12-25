import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { toolError } from '../utils/toolResult';

const SESSIONS_SQL = `
    SELECT
        session_id AS sessionId,
        login_name AS loginName,
        host_name AS hostName,
        program_name AS programName,
        status
    FROM sys.dm_exec_sessions
    WHERE DB_NAME(database_id) = @dbName
        AND session_id <> @@SPID`;

interface SessionRow {
    sessionId: number;
    loginName: string;
    hostName: string;
    programName: string;
}

type Pool = Awaited<ReturnType<typeof getPool>>;

/** Sessions on the database other than this one, optionally only the given ids (bound). */
async function findSessions(pool: Pool, databaseName: string, sessionIds?: number[]): Promise<SessionRow[]> {
    const request = pool.request().input('dbName', databaseName);
    let sql = SESSIONS_SQL;
    if (sessionIds && sessionIds.length > 0) {
        sessionIds.forEach((id, i) => request.input(`session${i}`, id));
        sql += ` AND session_id IN (${sessionIds.map((_, i) => `@session${i}`).join(',')})`;
    }
    return (await request.query<SessionRow>(sql)).recordset;
}

/** KILL takes no parameters; the id is an integer read from sys.dm_exec_sessions. */
async function killEach(pool: Pool, sessions: SessionRow[]) {
    const killed: SessionRow[] = [];
    const errors: { sessionId: number; error: string }[] = [];
    for (const session of sessions) {
        try {
            await pool.request().query(`KILL ${Math.trunc(Number(session.sessionId))}`);
            killed.push({
                sessionId: session.sessionId,
                loginName: session.loginName,
                hostName: session.hostName,
                programName: session.programName,
            });
        } catch (killErr) {
            errors.push({ sessionId: session.sessionId, error: killErr instanceof Error ? killErr.message : String(killErr) });
        }
    }
    return { killed, errors };
}

/**
 * Kill specific sessions connected to a database
 */
export async function killDatabaseSessions(databaseName: string, sessionIds?: number[]): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const sessions = await findSessions(pool, databaseName, sessionIds);
        if (sessions.length === 0) {
            return {
                success: true,
                data: { database: databaseName, sessionsKilled: 0, message: `No active sessions found for database '${databaseName}'.` },
            };
        }

        const { killed, errors } = await killEach(pool, sessions);
        if (errors.length > 0) {
            return toolError(
                'PARTIAL_KILL_FAILURE',
                `Killed ${killed.length} session(s), but ${errors.length} failed. Killed: ${JSON.stringify(killed)}, Errors: ${JSON.stringify(errors)}`,
                'Some sessions could not be killed. Check if they have active transactions.'
            );
        }
        return {
            success: true,
            data: {
                database: databaseName,
                sessionsKilled: killed.length,
                killedSessions: killed,
                message: `Killed ${killed.length} session(s) on database '${databaseName}'.`,
            },
        };
    } catch (err) {
        return mapSqlError(err, 'Kill database sessions');
    }
}
