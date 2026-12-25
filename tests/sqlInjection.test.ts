import { beforeEach, describe, expect, it, vi } from 'vitest';

// Captures every SQL text sent to the server; each test scripts the responses it needs.
const queries: string[] = [];
let respond: (sql: string) => unknown = () => ({ recordset: [] });

vi.mock('../src/config/database', () => ({
    getPool: async () => ({
        request: () => {
            const req = {
                input: () => req,
                query: async (sql: string) => {
                    queries.push(sql);
                    const result = respond(sql);
                    if (result instanceof Error) {
                        throw result;
                    }
                    return result;
                },
            };
            return req;
        },
    }),
    getConfig: () => ({ queryRowLimit: 100, queryTimeoutMs: 30000, payloadMaxBytes: 1048576 }),
}));

import { backupDatabase } from '../src/tools/backupTools';
import { createDatabase } from '../src/tools/createDatabaseTools';
import { searchAcrossDatabases } from '../src/tools/crossDatabaseSearchTools';
import { disconnectDatabaseUsers } from '../src/tools/databaseConnectionTools';
import { listTablesAll } from '../src/tools/databaseManagementTools';
import { analyzeNormalizationLevel } from '../src/tools/designAnalysisTools';
import { auditUserPermissions } from '../src/tools/permissionAuditTools';
import { restoreDatabase } from '../src/tools/restoreTools';

const PAYLOAD = "x'; DROP DATABASE prod; --";

beforeEach(() => {
    queries.length = 0;
    respond = () => ({ recordset: [] });
});

describe('SQL built from tool arguments', () => {
    it('backup_database quotes the path and description', async () => {
        respond = (sql) => (sql.includes('sys.databases') ? { recordset: [{ name: 'Sales' }] } : { recordset: [] });
        const result = await backupDatabase('Sales', `C:\\b\\${PAYLOAD}.bak`, 'FULL', PAYLOAD);
        expect(result.success).toBe(true);
        const backup = queries.find((q) => q.startsWith('BACKUP'));
        expect(backup).toBe(
            "BACKUP DATABASE [Sales] TO DISK = N'C:\\b\\x''; DROP DATABASE prod; --.bak' WITH FORMAT, COMPRESSION, NAME = N'x''; DROP DATABASE prod; --'"
        );
    });

    it('restore_database emits a valid WITH clause without moves or REPLACE', async () => {
        respond = (sql) =>
            sql.startsWith('RESTORE FILELISTONLY') ? { recordset: [{ LogicalName: 'Sales', Type: 'D' }] } : { recordset: [] };
        const result = await restoreDatabase('Sales', 'C:\\b\\s.bak');
        expect(result.success).toBe(true);
        expect(queries).toContain("RESTORE DATABASE [Sales] FROM DISK = N'C:\\b\\s.bak' WITH STATS = 10");
    });

    it('restore_database quotes MOVE targets and the database name', async () => {
        respond = (sql) =>
            sql.startsWith('RESTORE FILELISTONLY') ? { recordset: [{ LogicalName: "Sa'les", Type: 'D' }] } : { recordset: [] };
        await restoreDatabase('New]DB', 'C:\\b\\s.bak', { "Sa'les": `D:\\${PAYLOAD}.mdf` }, true);
        expect(queries).toContain(
            "RESTORE DATABASE [New]]DB] FROM DISK = N'C:\\b\\s.bak' WITH MOVE N'Sa''les' TO N'D:\\x''; DROP DATABASE prod; --.mdf', REPLACE, STATS = 10"
        );
    });

    it('restore_database sets MULTI_USER again when the restore fails', async () => {
        respond = (sql) => {
            if (sql.includes('sys.databases')) return { recordset: [{ name: 'Sales', state_desc: 'ONLINE' }] };
            if (sql.includes('dm_exec_sessions')) return { recordset: [{ connectionCount: 0 }] };
            if (sql.startsWith('RESTORE FILELISTONLY')) return { recordset: [{ LogicalName: 'Sales', Type: 'D' }] };
            if (sql.startsWith('RESTORE DATABASE')) return new Error('restore failed');
            return { recordset: [] };
        };
        const result = await restoreDatabase('Sales', 'C:\\b\\s.bak', undefined, true, true);
        expect(result.success).toBe(false);
        expect(queries.at(-1)).toBe("IF DB_ID(N'Sales') IS NOT NULL ALTER DATABASE [Sales] SET MULTI_USER");
    });

    it('create_database uses the instance default paths and rejects unsafe collations', async () => {
        respond = (sql) => {
            if (sql.includes('InstanceDefaultDataPath')) return { recordset: [{ dataPath: 'D:\\Data\\', logPath: 'L:\\Log\\' }] };
            if (sql.includes('sys.databases') && queries.some((q) => q.startsWith('CREATE'))) {
                return { recordset: [{ databaseName: 'Shop', databaseId: 9 }] };
            }
            return { recordset: [] };
        };
        expect((await createDatabase('Shop', 'Latin1_General_CI_AS; DROP DATABASE prod')).error?.errorCode).toBe('INVALID_COLLATION');

        const result = await createDatabase("Sh'op", 'Vietnamese_CI_AS', 100);
        expect(result.success).toBe(true);
        const create = queries.find((q) => q.startsWith('CREATE DATABASE'));
        expect(create).toContain("FILENAME = N'D:\\Data\\Sh''op.mdf'");
        expect(create).toContain("FILENAME = N'L:\\Log\\Sh''op_log.ldf'");
        expect(create).not.toContain('/var/opt/mssql');
        expect(create).toMatch(/ COLLATE Vietnamese_CI_AS$/);
    });

    it('read-only tools quote database names, keywords, schemas and user names', async () => {
        await listTablesAll(`x].sys.tables; ${PAYLOAD}`);
        expect(queries[0]).toContain("FROM [x]].sys.tables; x'; DROP DATABASE prod; --].sys.tables t");
        expect(queries[0]).toContain("N'x].sys.tables; x''; DROP DATABASE prod; --' AS databaseName");

        queries.length = 0;
        respond = (sql) => (sql.includes('sys.databases') ? { recordset: [{ name: 'A]B' }] } : { recordset: [] });
        await searchAcrossDatabases(PAYLOAD, ['tables']);
        expect(queries[1]).toContain('FROM [A]]B].sys.tables t');
        expect(queries[1]).toContain("LIKE N'%x''; DROP DATABASE prod; --%'");

        queries.length = 0;
        respond = () => ({ recordset: [] });
        await analyzeNormalizationLevel(PAYLOAD, PAYLOAD);
        expect(queries[0]).toContain("= N'x''; DROP DATABASE prod; --'");

        queries.length = 0;
        await auditUserPermissions(PAYLOAD);
        expect(queries[0]).toContain("AND dp.name = N'x''; DROP DATABASE prod; --'");
    });

    it('returns a structured error instead of throwing for an empty database name', async () => {
        respond = (sql) => (sql.includes('sys.databases') ? { recordset: [{ name: '', state_desc: 'ONLINE' }] } : { recordset: [] });
        for (const call of [
            () => createDatabase(''),
            () => restoreDatabase('', 'C:\\b\\s.bak'),
            () => disconnectDatabaseUsers(''),
        ]) {
            const result = await call();
            expect(result.success).toBe(false);
        }
        expect(queries.some((q) => q.includes('[]'))).toBe(false);
    });
});
