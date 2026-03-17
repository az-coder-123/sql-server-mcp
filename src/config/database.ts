import dotenv from 'dotenv';
import sql from 'mssql';

dotenv.config();

const dbConfig: sql.config = {
    server: process.env.DB_SERVER || 'localhost',
    port: parseInt(process.env.DB_PORT || '1433', 10),
    database: process.env.DB_DATABASE || 'master',
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    options: {
        encrypt: process.env.DB_ENCRYPT === 'true',
        trustServerCertificate: process.env.DB_TRUST_SERVER_CERT === 'true',
        readOnlyIntent: true,
    },
    requestTimeout: parseInt(process.env.QUERY_TIMEOUT_MS || '30000', 10),
    connectionTimeout: 15000,
    pool: {
        min: 2,
        max: 10,
        idleTimeoutMillis: 30000,
        acquireTimeoutMillis: 15000,
    },
};

let pool: sql.ConnectionPool | null = null;

export async function getPool(): Promise<sql.ConnectionPool> {
    if (!pool) {
        pool = await new sql.ConnectionPool(dbConfig).connect();
    }
    return pool;
}

export async function closePool(): Promise<void> {
    if (pool) {
        await pool.close();
        pool = null;
    }
}

export function getConfig() {
    return {
        queryRowLimit: parseInt(process.env.QUERY_ROW_LIMIT || '100', 10),
        queryTimeoutMs: parseInt(process.env.QUERY_TIMEOUT_MS || '30000', 10),
        payloadMaxBytes: parseInt(process.env.PAYLOAD_MAX_BYTES || '1048576', 10),
        cacheTtlSeconds: parseInt(process.env.SCHEMA_CACHE_TTL_SECONDS || '3600', 10),
    };
}
