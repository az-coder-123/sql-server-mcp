import dns from 'node:dns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockConnect = vi.fn();
const mockQuery = vi.fn();
const mockClose = vi.fn();
const mockRequest = vi.fn(() => ({ query: mockQuery }));
const mockPoolConstructor = vi.fn();

vi.mock('mssql', () => {
    class MockConnectionPool {
        config: unknown;
        constructor(config: unknown) {
            this.config = config;
            mockPoolConstructor(config);
        }
        connect = mockConnect;
        request = mockRequest;
        close = mockClose;
    }

    return {
        default: {
            ConnectionPool: MockConnectionPool,
        },
        ConnectionPool: MockConnectionPool,
    };
});

import {
    buildDbConfig,
    closePool,
    formatDatabaseConnectionError,
    getDatabaseTargetInfo,
    verifyDatabaseConnection,
} from '../src/config/database';

describe('database', () => {
    const originalEnv = { ...process.env };

    beforeEach(async () => {
        vi.clearAllMocks();
        await closePool();
        mockClose.mockResolvedValue(undefined);
        mockQuery.mockResolvedValue({ recordset: [{ connection_check: 1 }] });
        mockConnect.mockImplementation(async function (this: unknown) {
            return this;
        });
    });

    afterEach(async () => {
        await closePool();
        process.env = { ...originalEnv };
    });

    it('sets Node DNS default result order to ipv4first', () => {
        expect(dns.getDefaultResultOrder()).toBe('ipv4first');
    });

    describe('buildDbConfig', () => {
        it('uses default values when env vars are missing', () => {
            const config = buildDbConfig({});
            expect(config.server).toBe('localhost');
            expect(config.port).toBe(1433);
            expect(config.database).toBe('master');
            expect(config.user).toBeUndefined();
            expect(config.password).toBeUndefined();
            expect(config.options).toEqual({
                encrypt: false,
                trustServerCertificate: false,
                readOnlyIntent: true,
            });
            expect(config.requestTimeout).toBe(30000);
            expect(config.connectionTimeout).toBe(15000);
            expect(config.pool).toEqual({
                min: 2,
                max: 10,
                idleTimeoutMillis: 30000,
                acquireTimeoutMillis: 15000,
            });
        });

        it('applies custom environment overrides', () => {
            const config = buildDbConfig({
                DB_HOST: 'db.internal',
                DB_PORT: '1434',
                DB_NAME: 'AppDb',
                DB_USER: 'mcp_reader',
                DB_PASSWORD: 'super-secret-password',
                DB_ENCRYPT: 'true',
                DB_TRUST_SERVER_CERT: 'true',
                QUERY_TIMEOUT_MS: '45000',
                DB_CONNECTION_TIMEOUT_MS: '5000',
            });

            expect(config.server).toBe('db.internal');
            expect(config.port).toBe(1434);
            expect(config.database).toBe('AppDb');
            expect(config.user).toBe('mcp_reader');
            expect(config.password).toBe('super-secret-password');
            expect(config.options).toEqual({
                encrypt: true,
                trustServerCertificate: true,
                readOnlyIntent: true,
            });
            expect(config.requestTimeout).toBe(45000);
            expect(config.connectionTimeout).toBe(5000);
        });
    });

    describe('verifyDatabaseConnection', () => {
        it('connects, runs SELECT 1 check, and returns target info', async () => {
            process.env.DB_HOST = 'sql.example.local';
            process.env.DB_PORT = '1433';
            process.env.DB_NAME = 'SalesDb';

            const target = await verifyDatabaseConnection();

            expect(target).toEqual({
                server: 'sql.example.local',
                port: 1433,
                database: 'SalesDb',
            });
            expect(mockPoolConstructor).toHaveBeenCalledTimes(1);
            expect(mockConnect).toHaveBeenCalledTimes(1);
            expect(mockRequest).toHaveBeenCalledTimes(1);
            expect(mockQuery).toHaveBeenCalledWith('SELECT 1 AS connection_check');
            expect(mockClose).not.toHaveBeenCalled();
        });

        it('closes failed pool, rethrows error, and does not cache a broken pool on connect failure', async () => {
            const connectError = new Error('Connection refused');
            mockConnect.mockRejectedValueOnce(connectError);

            await expect(verifyDatabaseConnection()).rejects.toThrow('Connection refused');
            expect(mockClose).toHaveBeenCalledTimes(1);

            // Second attempt should create a fresh pool rather than reusing a broken one
            mockConnect.mockImplementationOnce(async function (this: unknown) {
                return this;
            });
            await verifyDatabaseConnection();
            expect(mockPoolConstructor).toHaveBeenCalledTimes(2);
            expect(mockConnect).toHaveBeenCalledTimes(2);
        });

        it('closes pool and rethrows error when SELECT 1 query fails', async () => {
            mockQuery.mockRejectedValueOnce(new Error('Permission denied'));

            await expect(verifyDatabaseConnection()).rejects.toThrow('Permission denied');
            expect(mockClose).toHaveBeenCalledTimes(1);
        });
    });

    describe('formatDatabaseConnectionError', () => {
        const target = { server: '127.0.0.1', port: 1433, database: 'MyDb' };

        it('formats login error 18456 and ELOGIN with credential hint', () => {
            const formatted18456 = formatDatabaseConnectionError(
                { number: 18456, message: "Login failed for user 'sa'." },
                target
            );
            expect(formatted18456).toContain(
                'Failed to connect to SQL Server (127.0.0.1:1433/MyDb) [18456]'
            );
            expect(formatted18456).toContain('DB_USER and DB_PASSWORD');

            const formattedElogin = formatDatabaseConnectionError(
                { code: 'ELOGIN', message: 'Login failed.' },
                target
            );
            expect(formattedElogin).toContain('[ELOGIN]');
            expect(formattedElogin).toContain('DB_USER and DB_PASSWORD');
        });

        it('formats database open error 4060 with DB_NAME hint', () => {
            const formatted = formatDatabaseConnectionError(
                { originalError: { info: { number: 4060 } }, message: 'Cannot open database.' },
                target
            );
            expect(formatted).toContain('[4060]');
            expect(formatted).toContain('DB_NAME');
        });

        it('formats TLS/self-signed certificate errors with encrypt/trust hint', () => {
            const formatted = formatDatabaseConnectionError(
                new Error('self-signed certificate in certificate chain'),
                target
            );
            expect(formatted).toContain('DB_ENCRYPT and DB_TRUST_SERVER_CERT');
        });

        it('formats network/socket/timeout errors with host/port/firewall hint', () => {
            const socketErr = formatDatabaseConnectionError(
                { code: 'ESOCKET', message: 'Failed to connect to 127.0.0.1:59999' },
                { server: '127.0.0.1', port: 59999, database: 'MyDb' }
            );
            expect(socketErr).toContain('[ESOCKET]');
            expect(socketErr).toContain('DB_HOST, DB_PORT, network reachability, and firewall rules');

            const timeoutErr = formatDatabaseConnectionError(
                { code: 'ETIMEOUT', message: 'Connection timeout' },
                target
            );
            expect(timeoutErr).toContain('[ETIMEOUT]');
            expect(timeoutErr).toContain('DB_HOST, DB_PORT');
        });

        it('formats generic errors and non-object errors without leaking DB_PASSWORD', () => {
            process.env.DB_PASSWORD = 'TOP_SECRET_PASSWORD_123';
            const formatted = formatDatabaseConnectionError('Unexpected failure', getDatabaseTargetInfo({
                DB_HOST: 'db.host',
                DB_PORT: '1433',
                DB_NAME: 'TestDb',
            }));
            expect(formatted).toContain('Failed to connect to SQL Server (db.host:1433/TestDb): Unexpected failure');
            expect(formatted).toContain('Hint:');
            expect(formatted).not.toContain('TOP_SECRET_PASSWORD_123');
        });
    });
});
