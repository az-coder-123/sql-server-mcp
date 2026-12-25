import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';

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
