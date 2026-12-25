import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb } from './helpers/fakeDb';

vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);

import { analyzeSchemaChangeImpact } from '../src/tools/changeImpactTools';
import { disconnectDatabaseUsers } from '../src/tools/databaseConnectionTools';
import { getDatabaseSummary, listTablesAll } from '../src/tools/databaseManagementTools';
import { suggestIndexOptimizations } from '../src/tools/performanceAnalysisTools';
import { describeTable } from '../src/tools/schemaTools';
import { analyzeTable } from '../src/tools/tableAnalysisTools';
import type { ToolSuccess } from '../src/types';

beforeEach(() => fakeDb.reset());

const dataOf = async (result: Promise<unknown>) => ((await result) as ToolSuccess).data as Record<string, unknown>;

describe('analyzeTable', () => {
    it('reads names from the catalog before inlining them quoted', async () => {
        fakeDb.respond = (sql) =>
            sql.includes('INFORMATION_SCHEMA.COLUMNS')
                ? [
                      { ColumnName: 'a]b', DataType: 'int' },
                      { ColumnName: 'Notes', DataType: 'ntext' },
                  ]
                : sql.includes('[RowCount]')
                  ? [{ RowCount: '4' }]
                  : sql.includes('NullCount')
                    ? [{ NullCount: 1, DistinctCount: 3 }]
                    : [];
        const data = await dataOf(analyzeTable('x]y', 'dbo'));
        const sql = fakeDb.sqlTexts();
        expect(sql[0]).toContain('TABLE_SCHEMA = @schema');
        expect(sql[1]).toContain('FROM [dbo].[x]]y]');
        expect(sql.join('\n')).toContain('[a]]b] IS NULL');
        // ntext cannot be grouped or counted distinct
        expect(sql.some((s) => s.includes('COUNT(DISTINCT [Notes])') || s.includes('GROUP BY [Notes]'))).toBe(false);
        expect(data.rowCount).toBe(4);
        expect(data.columnAnalysis).toMatchObject([{ nullPercentage: 25, distinctCount: 3 }, { distinctCount: 3 }]);
    });

    it('checks the table exists before counting rows', async () => {
        const result = await analyzeTable('Missing');
        expect(result.error?.errorCode).toBe('TABLE_NOT_FOUND');
        expect(fakeDb.queries).toHaveLength(1);
    });
});

describe('database management', () => {
    it('getDatabaseSummary measures used space without FILEPROPERTY, which reads the current database only', async () => {
        fakeDb.respond = (sql) =>
            sql.includes('FROM sys.databases')
                ? [{ name: 'Sales', database_id: 5, create_date: null, collation_name: 'x' }]
                : sql.includes('AS tables')
                  ? [{ tables: 3, views: 1, storedProcedures: 2, functions: 0, usedMB: 10.456, totalMB: 64 }]
                  : [];
        const data = await dataOf(getDatabaseSummary('Sales'));
        const sql = fakeDb.sqlTexts().join('\n');
        expect(sql).not.toContain('FILEPROPERTY');
        expect(sql).toContain('[Sales].sys.allocation_units');
        expect(data.statistics).toEqual({ tables: 3, views: 1, storedProcedures: 2, functions: 0 });
        expect(data.size).toEqual({ usedMB: 10.46, totalMB: 64 });
    });

    it('listTablesAll quotes database names with QUOTENAME and survives a server without user databases', async () => {
        fakeDb.respond = () => ({ recordset: undefined as never });
        const data = await dataOf(listTablesAll());
        expect(fakeDb.queries[0].sql).toContain("QUOTENAME(d.name, '''')");
        expect(fakeDb.queries[0].sql).not.toContain("'[' + d.name");
        expect(data).toMatchObject({ totalTables: 0, databases: {} });
    });

    it('disconnectDatabaseUsers reports the access mode the database had', async () => {
        fakeDb.respond = (sql) =>
            sql.includes('sys.databases')
                ? [{ name: 'Sales', state_desc: 'ONLINE', user_access_desc: 'RESTRICTED_USER' }]
                : sql.includes('connectionCount')
                  ? [{ connectionCount: 2 }]
                  : [];
        const data = await dataOf(disconnectDatabaseUsers('Sales', 'MULTI_USER'));
        expect(data).toMatchObject({ previousMode: 'RESTRICTED_USER', newMode: 'MULTI_USER' });
        expect(fakeDb.sqlTexts().at(-1)).toBe('ALTER DATABASE [Sales] SET MULTI_USER');
    });
});

describe('object resolution', () => {
    it('analyzeSchemaChangeImpact finds dependents by the quoted table id in any schema', async () => {
        await analyzeSchemaChangeImpact('dbo', "Order's");
        const sql = fakeDb.queries[0].sql;
        expect(sql).toContain("sed.referenced_id = OBJECT_ID(QUOTENAME(N'dbo') + '.' + QUOTENAME(N'Order''s'))");
        expect(sql).not.toContain('OBJECT_SCHEMA_NAME(referencing_id) =');
    });

    it('describeTable matches descriptions by column id', async () => {
        await describeTable('Orders');
        expect(fakeDb.queries[0].sql).toContain("COLUMNPROPERTY(OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table)), c.COLUMN_NAME, 'ColumnId')");
    });

    it('suggestIndexOptimizations reads missing indexes of the current database only', async () => {
        await suggestIndexOptimizations('dbo', 5);
        expect(fakeDb.queries[0].sql).toContain('mid.database_id = DB_ID()');
        expect(fakeDb.queries).toHaveLength(3);
    });
});
