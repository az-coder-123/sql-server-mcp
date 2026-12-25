import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb, sqlError } from './helpers/fakeDb';

vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);

import { compareSchemas } from '../src/tools/schemaComparisonTools';
import { diffMaps } from '../src/utils/diffMaps';
import type { SchemaComparison, ToolSuccess } from '../src/types';

beforeEach(() => fakeDb.reset());

type Rows = Record<string, unknown>[];

/** Answers per side (by the bound @schema) and per catalog view queried. */
function catalog(sides: Record<string, Partial<Record<'tables' | 'columns' | 'indexes' | 'objects' | 'views' | 'procedures', Rows>>>) {
    fakeDb.respond = (sql, inputs) => {
        const side = sides[String(inputs.schema)] ?? {};
        const view = (['columns', 'indexes', 'objects', 'views', 'procedures', 'tables'] as const).find((v) =>
            new RegExp(`FROM (\\[[^\\]]+\\]\\.)?sys\\.${v}\\b`).test(sql)
        )!;
        return side[view] ?? [];
    };
}

async function compare(...args: Parameters<typeof compareSchemas>): Promise<SchemaComparison> {
    const result = await compareSchemas(...args);
    expect(result.success).toBe(true);
    return (result as ToolSuccess).data as SchemaComparison;
}

const column = (name: string, dataType: string, isNullable = false) => ({ name, dataType, isNullable, defaultValue: null, maxLength: null });

describe('diffMaps', () => {
    it('classifies removed, modified and added names', () => {
        const source = new Map([['a', 1], ['b', 2], ['c', 3]]);
        const target = new Map([['b', 2], ['c', 4], ['d', 5]]);
        expect(diffMaps(source, target)).toEqual([
            { name: 'a', changeType: 'removed', oldValue: 1 },
            { name: 'c', changeType: 'modified', oldValue: 3, newValue: 4 },
            { name: 'd', changeType: 'added', newValue: 5 },
        ]);
    });
});

describe('compareSchemas', () => {
    it('reports added and removed tables, views and procedures', async () => {
        catalog({
            dbo: {
                tables: [{ name: 'Orders' }, { name: 'Legacy' }],
                views: [{ name: 'vA', definition: 'SELECT 1' }],
                procedures: [{ name: 'pA', definition: 'v1' }],
            },
            staging: {
                tables: [{ name: 'Orders' }, { name: 'New' }],
                views: [{ name: 'vA', definition: 'SELECT 2' }, { name: 'vB', definition: 'SELECT 3' }],
            },
        });
        const result = await compare('dbo', 'staging');

        expect(result.summary).toEqual({
            tablesAdded: 1,
            tablesModified: 0,
            tablesRemoved: 1,
            viewsAdded: 1,
            viewsModified: 1,
            viewsRemoved: 0,
            proceduresAdded: 0,
            proceduresModified: 0,
            proceduresRemoved: 1,
        });
        expect(result.viewChanges[0]).toEqual({ viewName: 'vA', changeType: 'modified', oldDefinition: 'SELECT 1', newDefinition: 'SELECT 2' });
    });

    it('detects column, index and constraint changes in a shared table', async () => {
        catalog({
            dbo: {
                tables: [{ name: 'Orders' }],
                columns: [column('Id', 'INT'), column('Note', 'NVARCHAR(50)', true), column('Gone', 'INT')],
                indexes: [
                    { name: 'IX_Same', definition: 'CREATE NONCLUSTERED INDEX [IX_Same] ON [dbo].[Orders] ([Id] ASC)' },
                    { name: 'IX_Changed', definition: 'CREATE NONCLUSTERED INDEX [IX_Changed] ON [dbo].[Orders] ([Id] ASC)' },
                ],
                objects: [{ name: 'PK_Orders', definition: 'PRIMARY KEY' }, { name: 'CK_Old', definition: 'CHECK ([Id]>(0))' }],
            },
            staging: {
                tables: [{ name: 'Orders' }],
                columns: [column('Id', 'INT'), column('Note', 'NVARCHAR(100)', false), column('Added', 'BIT')],
                indexes: [
                    { name: 'IX_Same', definition: 'CREATE NONCLUSTERED INDEX [IX_Same] ON [staging].[Orders] ([Id] ASC)' },
                    { name: 'IX_Changed', definition: 'CREATE NONCLUSTERED INDEX [IX_Changed] ON [staging].[Orders] ([Id] DESC)' },
                    { name: 'IX_Data_new', definition: 'CREATE NONCLUSTERED INDEX [IX_Data_new] ON [staging].[Orders] ([Id] ASC)' },
                ],
                objects: [{ name: 'PK_Orders', definition: 'PRIMARY KEY' }, { name: 'CK_Old', definition: 'CHECK ([Id]>(1))' }],
            },
        });
        const [table] = (await compare('dbo', 'staging')).tableChanges;

        expect(table.changeType).toBe('modified');
        expect(table.columnChanges.map((c) => `${c.changeType} ${c.columnName}`)).toEqual(['modified Note', 'removed Gone', 'added Added']);
        expect(table.columnChanges[0].newDefinition).toMatchObject({ dataType: 'NVARCHAR(100)', isNullable: false });
        // Same index in another schema is unchanged; a changed one is dropped and recreated by name.
        expect(table.indexChanges.map((c) => `${c.changeType} ${c.indexName}`)).toEqual([
            'removed IX_Changed',
            'added IX_Changed',
            'added IX_Data_new',
        ]);
        expect(table.constraintChanges).toEqual([{ constraintName: 'CK_Old', changeType: 'modified', definition: 'CHECK ([Id]>(1))' }]);
    });

    it('omits a shared table with no differences', async () => {
        const same = { tables: [{ name: 'Orders' }], columns: [column('Id', 'INT')] };
        catalog({ dbo: same, staging: same });
        expect((await compare('dbo', 'staging')).tableChanges).toEqual([]);
    });

    it('reads the target side from another database through three-part catalog names', async () => {
        catalog({});
        await compare(undefined, undefined, 'Other]Db');
        const sqls = fakeDb.sqlTexts();
        expect(sqls.some((sql) => sql.includes('FROM [Other]]Db].sys.tables'))).toBe(true);
        expect(sqls.some((sql) => sql.includes('OBJECT_ID'))).toBe(false);
    });

    it('maps database errors', async () => {
        fakeDb.respond = () => sqlError(916, 'not able to access the database');
        expect((await compareSchemas('dbo', 'dbo', 'Other')).success).toBe(false);
    });
});
