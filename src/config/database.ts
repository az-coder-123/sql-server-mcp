import dns from 'node:dns';
import dotenv from 'dotenv';
import sql from 'mssql';

// Prefer IPv4 when DB_HOST resolves to both A and AAAA records: many SQL Server
// instances listen only on IPv4, and Node 17+ otherwise tries IPv6 first (ECONNREFUSED / timeouts).
// Note: this applies process-wide.
dns.setDefaultResultOrder('ipv4first');
// quiet: dotenv 17 logs to stdout by default, which corrupts the stdio JSON-RPC stream.
dotenv.config({ quiet: true });

export interface DatabaseTargetInfo {
    server: string;
    port: number;
    database: string;
}

interface SqlConnectionErrorLike {
    number?: number;
    code?: string | number;
    message?: string;
    originalError?: {
        code?: string | number;
        message?: string;
        info?: {
            number?: number;
        };
    };
}

export function getDatabaseTargetInfo(env: NodeJS.ProcessEnv = process.env): DatabaseTargetInfo {
    return {
        server: env.DB_HOST || 'localhost',
        port: parseInt(env.DB_PORT || '1433', 10),
        database: env.DB_NAME || 'master',
    };
}

export function buildDbConfig(env: NodeJS.ProcessEnv = process.env): sql.config {
    const target = getDatabaseTargetInfo(env);
    return {
        server: target.server,
        port: target.port,
        database: target.database,
        user: env.DB_USER,
        password: env.DB_PASSWORD,
        options: {
            encrypt: env.DB_ENCRYPT === 'true',
            trustServerCertificate: env.DB_TRUST_SERVER_CERT === 'true',
            readOnlyIntent: true,
        },
        requestTimeout: parseInt(env.QUERY_TIMEOUT_MS || '30000', 10),
        connectionTimeout: parseInt(env.DB_CONNECTION_TIMEOUT_MS || '15000', 10),
        pool: {
            min: 2,
            max: 10,
            idleTimeoutMillis: 30000,
            acquireTimeoutMillis: 15000,
        },
    };
}

let pool: sql.ConnectionPool | null = null;

export async function getPool(): Promise<sql.ConnectionPool> {
    if (!pool) {
        const newPool = new sql.ConnectionPool(buildDbConfig());
        try {
            pool = await newPool.connect();
        } catch (err) {
            await newPool.close().catch(() => {});
            throw err;
        }
    }
    return pool;
}

export async function closePool(): Promise<void> {
    if (pool) {
        await pool.close();
        pool = null;
    }
}

export async function verifyDatabaseConnection(): Promise<DatabaseTargetInfo> {
    const target = getDatabaseTargetInfo();
    try {
        const activePool = await getPool();
        await activePool.request().query('SELECT 1 AS connection_check');
        return target;
    } catch (err) {
        await closePool().catch(() => {});
        throw err;
    }
}

export function formatDatabaseConnectionError(
    err: unknown,
    target: DatabaseTargetInfo = getDatabaseTargetInfo()
): string {
    const sqlErr = typeof err === 'object' && err !== null ? (err as SqlConnectionErrorLike) : {};
    const number = sqlErr.number ?? sqlErr.originalError?.info?.number;
    const rawCode = number ?? sqlErr.code ?? sqlErr.originalError?.code;
    const code = rawCode !== undefined && rawCode !== '' ? String(rawCode) : '';
    const message = sqlErr.message || sqlErr.originalError?.message || String(err);

    let hint: string;
    if (number === 18456 || rawCode === 'ELOGIN') {
        hint = 'Check DB_USER and DB_PASSWORD environment variables.';
    } else if (number === 4060) {
        hint = 'Check DB_NAME and ensure the login has access to that database.';
    } else if (/self-signed|certificate|tls|ssl/i.test(message)) {
        hint = 'Check DB_ENCRYPT and DB_TRUST_SERVER_CERT environment variables.';
    } else if (
        rawCode === 'ESOCKET' ||
        rawCode === 'ETIMEOUT' ||
        rawCode === 'ECONNREFUSED' ||
        rawCode === 'ENOTFOUND' ||
        /connect|timeout|socket|getaddrinfo/i.test(message)
    ) {
        hint = 'Check DB_HOST, DB_PORT, network reachability, and firewall rules.';
    } else {
        hint =
            'Check SQL Server connection environment variables (DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD, DB_ENCRYPT, DB_TRUST_SERVER_CERT).';
    }

    return `Failed to connect to SQL Server (${target.server}:${target.port}/${target.database})${code ? ` [${code}]` : ''}: ${message}\nHint: ${hint}`;
}

export function getConfig() {
    return {
        queryRowLimit: parseInt(process.env.QUERY_ROW_LIMIT || '100', 10),
        queryTimeoutMs: parseInt(process.env.QUERY_TIMEOUT_MS || '30000', 10),
        payloadMaxBytes: parseInt(process.env.PAYLOAD_MAX_BYTES || '1048576', 10),
        cacheTtlSeconds: parseInt(process.env.SCHEMA_CACHE_TTL_SECONDS || '3600', 10),
    };
}
