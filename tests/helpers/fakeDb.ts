/**
 * In-memory stand-in for the mssql pool used by every tool handler.
 *
 * Usage in a test file (vi.mock is hoisted, so import the module inside the factory):
 *   vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);
 *
 * Each query is recorded with its bound inputs; `fakeDb.respond` decides the result.
 * Return rows (an array), a full result object, or an Error to make the query fail.
 */

export interface RecordedQuery {
    sql: string;
    inputs: Record<string, unknown>;
}

type Rows = Record<string, unknown>[];
type Response = Rows | { recordset: Rows; recordsets?: Rows[] } | Error;

const DEFAULT_CONFIG = {
    queryRowLimit: 100,
    queryTimeoutMs: 30000,
    payloadMaxBytes: 1048576,
    cacheTtlSeconds: 3600,
};

export const fakeDb = {
    queries: [] as RecordedQuery[],
    /** Values returned by getConfig(); tests may override fields and reset() restores them. */
    config: { ...DEFAULT_CONFIG },
    respond: (_sql: string, _inputs: Record<string, unknown>): Response => [],
    reset() {
        this.queries.length = 0;
        this.respond = () => [];
        this.config = { ...DEFAULT_CONFIG };
    },
    /** All SQL texts sent so far, in order. */
    sqlTexts(): string[] {
        return this.queries.map((q) => q.sql);
    },
};

/** Builds a mssql-like request error with the SQL Server error number. */
export function sqlError(number: number, message: string): Error {
    return Object.assign(new Error(message), { number, code: 'EREQUEST' });
}

function toResult(response: Exclude<Response, Error>) {
    if (Array.isArray(response)) {
        return { recordset: response, recordsets: [response], rowsAffected: [response.length] };
    }
    // A batch that returns no result set (e.g. EXEC skipped by IF) leaves recordset undefined.
    return { recordsets: [response.recordset], rowsAffected: [response.recordset?.length ?? 0], ...response };
}

const pool = {
    request() {
        const inputs: Record<string, unknown> = {};
        const request = {
            // mssql accepts input(name, value) and input(name, type, value)
            input(name: string, ...rest: unknown[]) {
                inputs[name] = rest.length > 1 ? rest[1] : rest[0];
                return request;
            },
            async query(sql: string) {
                fakeDb.queries.push({ sql, inputs: { ...inputs } });
                const response = fakeDb.respond(sql, inputs);
                if (response instanceof Error) {
                    throw response;
                }
                return toResult(response);
            },
        };
        return request;
    },
    async close() {},
};

export const databaseModule = {
    getPool: async () => pool,
    closePool: async () => {},
    getConfig: () => fakeDb.config,
};
