import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb } from './helpers/fakeDb';

vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);

import { createMigrationScripts } from '../src/tools/migrationTools';
import { MigrationScript, TableChange } from '../src/types';

beforeEach(() => {
    fakeDb.reset();
});

function change(partial: Partial<TableChange> & Pick<TableChange, 'tableName' | 'changeType'>): TableChange {
    return { columnChanges: [], indexChanges: [], constraintChanges: [], ...partial };
}

async function scripts(changes: TableChange[], schema?: string): Promise<MigrationScript[]> {
    const result = await createMigrationScripts(changes, schema);
    expect(result.success).toBe(true);
    return result.data as MigrationScript[];
}

describe('createMigrationScripts', () => {
    it('creates a table from the live definition, with PK, defaults and foreign keys', async () => {
        fakeDb.respond = (sql) =>
            sql.includes('sys.foreign_keys')
                ? [{ fk_name: 'FK_Orders_Customers', fk_col: 'CustomerId', ref_schema: 'dbo', ref_table: 'Customers', ref_col: 'Id' }]
                : [
                      // mssql returns bit columns as booleans
                      { column_name: 'Id', data_type: 'INT', is_nullable: false, default_value: null, pk_name: 'PK_Orders', identity_spec: 'IDENTITY(1,1)' },
                      { column_name: 'Note]x', data_type: 'NVARCHAR(50)', is_nullable: true, default_value: "('n/a')", pk_name: null, identity_spec: null },
                  ];
        const [script] = await scripts([change({ tableName: 'Orders', changeType: 'added' })]);

        expect(script.type).toBe('create');
        expect(script.riskLevel).toBe('low');
        expect(script.name).toMatch(/^m_\d+_create_orders$/);
        expect(script.upScript).toBe(
            [
                '-- Create table dbo.Orders',
                'CREATE TABLE [dbo].[Orders] (',
                '    [Id] INT IDENTITY(1,1) NOT NULL,',
                "    [Note]]x] NVARCHAR(50) NULL CONSTRAINT [DF_Orders_Note]]x] DEFAULT ('n/a'),",
                '    CONSTRAINT [PK_Orders] PRIMARY KEY ([Id]),',
                '    CONSTRAINT [FK_Orders_Customers] FOREIGN KEY ([CustomerId]) REFERENCES [dbo].[Customers] ([Id])',
                ');',
            ].join('\n')
        );
        expect(script.downScript).toBe('-- Drop table dbo.Orders\nDROP TABLE [dbo].[Orders];');
        // The table is looked up with bound parameters, and nvarchar lengths are halved (bytes -> chars).
        expect(fakeDb.queries[0].inputs).toEqual({ schema: 'dbo', table: 'Orders' });
        expect(fakeDb.queries[0].sql).toContain('c.max_length / 2');
    });

    it('emits one table-level constraint for a composite primary key and foreign key', async () => {
        fakeDb.respond = (sql) =>
            sql.includes('sys.foreign_keys')
                ? [
                      { fk_name: 'FK_Lines_Orders', fk_col: 'OrderId', ref_schema: 'dbo', ref_table: 'Orders', ref_col: 'Id' },
                      { fk_name: 'FK_Lines_Orders', fk_col: 'Region', ref_schema: 'dbo', ref_table: 'Orders', ref_col: 'Region' },
                  ]
                : [
                      { column_name: 'OrderId', data_type: 'INT', is_nullable: false, default_value: null, pk_name: 'PK_Lines', identity_spec: null },
                      { column_name: 'Region', data_type: 'CHAR(2)', is_nullable: false, default_value: null, pk_name: 'PK_Lines', identity_spec: null },
                  ];
        const [script] = await scripts([change({ tableName: 'Lines', changeType: 'added' })]);

        expect(script.upScript).toContain('    CONSTRAINT [PK_Lines] PRIMARY KEY ([OrderId], [Region]),');
        expect(script.upScript).toContain(
            '    CONSTRAINT [FK_Lines_Orders] FOREIGN KEY ([OrderId], [Region]) REFERENCES [dbo].[Orders] ([Id], [Region])'
        );
        expect(script.upScript.match(/PRIMARY KEY/g)).toHaveLength(1);
    });

    it('drops a table with high risk and a manual-only down script', async () => {
        const [script] = await scripts([change({ tableName: 'Old', changeType: 'removed' })], 'archive');
        expect(script).toMatchObject({ type: 'drop', riskLevel: 'high' });
        expect(script.upScript).toBe('-- Drop table archive.Old\nDROP TABLE [archive].[Old];');
        expect(script.downScript).toMatch(/not available/);
        expect(fakeDb.queries).toHaveLength(0);
    });

    it('alters columns with valid syntax, lengths and reversed down steps', async () => {
        const [script] = await scripts([
            change({
                tableName: 'Orders',
                changeType: 'modified',
                columnChanges: [
                    {
                        columnName: 'Code',
                        changeType: 'added',
                        newDefinition: { dataType: 'nvarchar', isNullable: false, defaultValue: "('')", maxLength: 20 },
                    },
                    {
                        columnName: 'Notes',
                        changeType: 'modified',
                        oldDefinition: { dataType: 'varchar', isNullable: true, defaultValue: null, maxLength: -1 },
                        newDefinition: { dataType: 'nvarchar(200)', isNullable: true, defaultValue: "('x')", maxLength: 999 },
                    },
                    {
                        columnName: 'Legacy',
                        changeType: 'removed',
                        oldDefinition: { dataType: 'int', isNullable: true, defaultValue: '((0))', maxLength: 4 },
                    },
                    { columnName: 'Gone', changeType: 'removed' },
                ],
                constraintChanges: [{ constraintName: 'UQ_Orders_Code', changeType: 'added', definition: 'CONSTRAINT [UQ_Orders_Code] UNIQUE ([Code])' }],
            }),
        ]);

        expect(script.type).toBe('alter');
        expect(script.riskLevel).toBe('high'); // a column is removed
        expect(script.estimatedTime).toBe(18);
        expect(script.description).toBe('Alter table Orders (4 columns, 0 indexes, 1 constraints)');
        expect(script.upScript.split('\n')).toEqual([
            '-- Alter table dbo.Orders',
            "ALTER TABLE [dbo].[Orders] ADD [Code] nvarchar(20) NOT NULL DEFAULT ('');",
            'ALTER TABLE [dbo].[Orders] ALTER COLUMN [Notes] nvarchar(200) NULL;',
            'ALTER TABLE [dbo].[Orders] DROP COLUMN [Legacy];',
            'ALTER TABLE [dbo].[Orders] DROP COLUMN [Gone];',
            'ALTER TABLE [dbo].[Orders] ADD CONSTRAINT [UQ_Orders_Code] UNIQUE ([Code]);',
        ]);
        // Reverse order: the constraint on the new column is dropped before the column.
        expect(script.downScript.split('\n')).toEqual([
            '-- Revert alterations for dbo.Orders',
            'ALTER TABLE [dbo].[Orders] DROP CONSTRAINT [UQ_Orders_Code];',
            'ALTER TABLE [dbo].[Orders] ADD [Legacy] int NULL DEFAULT ((0));',
            'ALTER TABLE [dbo].[Orders] ALTER COLUMN [Notes] varchar(MAX) NULL;',
            'ALTER TABLE [dbo].[Orders] DROP COLUMN [Code];',
        ]);
    });

    it('handles index and constraint changes, and medium risk for additive changes', async () => {
        const [indexes, additive] = await scripts([
            change({
                tableName: 'T',
                changeType: 'modified',
                indexChanges: [
                    { indexName: 'IX_New', changeType: 'added', definition: 'CREATE INDEX [IX_New] ON [dbo].[T] ([A]);' },
                    { indexName: 'IX_Old', changeType: 'removed', definition: 'CREATE INDEX [IX_Old] ON [dbo].[T] ([B]);' },
                    { indexName: 'IX_Gone', changeType: 'removed' },
                    { indexName: 'IX_NoDef', changeType: 'added' },
                ],
                constraintChanges: [
                    { constraintName: 'CK_Old', changeType: 'removed', definition: 'CONSTRAINT [CK_Old] CHECK ([A] > 0)' },
                    { constraintName: 'CK_Mod', changeType: 'modified', definition: 'CONSTRAINT [CK_Mod] CHECK ([A] > 1)' },
                    { constraintName: 'CK_ModNoDef', changeType: 'modified' },
                    { constraintName: 'CK_Gone', changeType: 'removed' },
                ],
            }),
            change({
                tableName: 'U',
                changeType: 'modified',
                columnChanges: [{ columnName: 'X', changeType: 'added', newDefinition: { dataType: 'int', isNullable: true, defaultValue: null, maxLength: null } }],
            }),
        ]);

        expect(indexes.upScript.split('\n').slice(1)).toEqual([
            'CREATE INDEX [IX_New] ON [dbo].[T] ([A]);',
            'DROP INDEX [IX_Old] ON [dbo].[T];',
            'DROP INDEX [IX_Gone] ON [dbo].[T];',
            'ALTER TABLE [dbo].[T] DROP CONSTRAINT [CK_Old];',
            'ALTER TABLE [dbo].[T] DROP CONSTRAINT [CK_Mod];',
            'ALTER TABLE [dbo].[T] ADD CONSTRAINT [CK_Mod] CHECK ([A] > 1);',
            'ALTER TABLE [dbo].[T] DROP CONSTRAINT [CK_ModNoDef];',
            'ALTER TABLE [dbo].[T] DROP CONSTRAINT [CK_Gone];',
        ]);
        expect(indexes.downScript).toContain('-- Note: Modified constraint');
        expect(indexes.downScript.split('\n').at(-1)).toBe('DROP INDEX [IX_New] ON [dbo].[T];');
        expect(indexes.riskLevel).toBe('high');

        expect(additive.riskLevel).toBe('medium');
        expect(additive.upScript).toContain('ADD [X] int NULL;');
    });

    it('maps database errors', async () => {
        fakeDb.respond = () => Object.assign(new Error('boom'), { number: 229 });
        const result = await createMigrationScripts([change({ tableName: 'T', changeType: 'added' })]);
        expect(result.success).toBe(false);
        expect(result.error?.errorCode).toBe(229);
    });
});
