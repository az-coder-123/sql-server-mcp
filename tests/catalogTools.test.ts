import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb } from './helpers/fakeDb';

vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);

import { listConstraints } from '../src/tools/constraintTools';
import { getTableDependencies } from '../src/tools/dependencyTools';
import { listSchemas } from '../src/tools/schemaManagementTools';
import { listStoredProcedures } from '../src/tools/storedProcedureTools';
import { getColumnUsage } from '../src/tools/usageTools';
import { getUserPermissions, listUsers } from '../src/tools/userTools';
import type { ToolSuccess } from '../src/types';

beforeEach(() => fakeDb.reset());

const dataOf = async (result: Promise<unknown>) => ((await result) as ToolSuccess).data;

describe('listSchemas and listUsers', () => {
    it('counts tables and views in one query', async () => {
        fakeDb.respond = () => [
            { SchemaName: 'dbo', Owner: 'dbo', TableCount: 2, ViewCount: 0 },
            { SchemaName: 'empty', Owner: 'dbo', TableCount: 0, ViewCount: 0 },
        ];
        const data = await dataOf(listSchemas());
        expect(fakeDb.queries).toHaveLength(1);
        expect(data).toEqual([
            { name: 'dbo', owner: 'dbo', tableCount: 2, viewCount: 0, hasUserObjects: true },
            { name: 'empty', owner: 'dbo', tableCount: 0, viewCount: 0, hasUserObjects: false },
        ]);
    });

    it('reads role memberships of all users in one query', async () => {
        fakeDb.respond = (sql) =>
            sql.includes('database_role_members')
                ? [
                      { UserName: 'app', RoleName: 'db_datareader' },
                      { UserName: 'app', RoleName: 'db_datawriter' },
                  ]
                : [
                      { UserName: 'app', UserType: 'SQL_USER', DefaultSchema: 'dbo', AuthenticationType: 'SQL_LOGIN', LoginName: 'app' },
                      { UserName: 'report', UserType: 'SQL_USER', DefaultSchema: 'dbo', AuthenticationType: null, LoginName: null },
                  ];
        const data = (await dataOf(listUsers())) as { name: string; roles: string[] }[];
        expect(fakeDb.queries).toHaveLength(2);
        expect(data.map((u) => [u.name, u.roles])).toEqual([
            ['app', ['db_datareader', 'db_datawriter']],
            ['report', []],
        ]);
    });
});

describe('getUserPermissions', () => {
    it('reads grant option from state W and resolves objects by permission class', async () => {
        fakeDb.respond = () => [
            { ObjectType: 'USER_TABLE', ObjectName: 'Orders', SchemaName: 'dbo', PermissionName: 'SELECT', State: 'GRANT_WITH_GRANT_OPTION', GrantOption: true, ColumnName: null },
        ];
        const data = (await dataOf(getUserPermissions('app', 'table'))) as Record<string, unknown>[];
        const { sql, inputs } = fakeDb.queries[0];
        expect(sql).not.toContain('is_grant_option');
        expect(sql).toContain("p.state = 'W'");
        expect(sql).toContain('p.class = 1 AND p.major_id = o.object_id');
        expect(sql).toContain("AND o.type = 'U'");
        expect(inputs).toEqual({ user: 'app' });
        expect(data[0]).toMatchObject({ objectName: 'Orders', grantOption: true, columnName: null });
    });

    it('ignores an unknown object type filter and reports a user without permissions', async () => {
        const result = await getUserPermissions('ghost', 'SEQUENCE');
        expect(fakeDb.queries[0].sql).not.toMatch(/AND (o\.type|p\.class) /);
        expect(result.success).toBe(false);
        expect(result.error?.errorCode).toBe('USER_NOT_FOUND');
    });
});

describe('listConstraints', () => {
    it('reads columns from the catalog views that hold them, with F as the foreign key type', async () => {
        await listConstraints('Orders');
        const sql = fakeDb.queries[0].sql;
        for (const view of ['sys.key_constraints', 'sys.foreign_key_columns', 'sys.check_constraints', 'sys.default_constraints']) {
            expect(sql).toContain(view);
        }
        expect(sql).toContain("con.type IN ('PK', 'UQ', 'F', 'C', 'D')");
    });

    it('groups key columns and keeps a table-level check constraint without columns', async () => {
        const row = (name: string, type: string, column: string | null, definition: string | null = null) => ({
            SchemaName: 'dbo', TableName: 'Orders', ConstraintName: name, ConstraintType: type, ColumnName: column, Definition: definition,
        });
        fakeDb.respond = () => [
            row('PK_Orders', 'PRIMARY_KEY_CONSTRAINT', 'Id'),
            row('PK_Orders', 'PRIMARY_KEY_CONSTRAINT', 'Line'),
            row('CK_Dates', 'CHECK_CONSTRAINT', null, '([End]>[Start])'),
        ];
        const data = (await dataOf(listConstraints())) as { constraintName: string; columns: string[]; definition: string | null }[];
        expect(data.map((c) => [c.constraintName, c.columns, c.definition])).toEqual([
            ['PK_Orders', ['Id', 'Line'], null],
            ['CK_Dates', [], '([End]>[Start])'],
        ]);
    });
});

describe('dependency and usage tools', () => {
    it('getColumnUsage matches the referenced column, not a column of the referencing module', async () => {
        fakeDb.respond = (sql) => (sql.includes('[Exists]') ? [{ Exists: 1 }] : sql.includes('ViewName') ? [{ ViewName: 'dbo.vOrders' }] : []);
        const data = (await dataOf(getColumnUsage('Orders', 'Total'))) as Record<string, unknown>;
        const viewSql = fakeDb.sqlTexts().find((s) => s.includes('ViewName'))!;
        expect(viewSql).toContain('sed.referenced_id = c.object_id');
        expect(viewSql).toContain('SCHEMA_NAME(referencing.schema_id)');
        expect(data.referencedInViews).toEqual(['dbo.vOrders']);
    });

    it('getTableDependencies maps both directions of foreign keys', async () => {
        fakeDb.respond = (sql) =>
            sql.includes('[Exists]')
                ? [{ Exists: 1 }]
                : sql.includes('ReferencedSchema')
                  ? [{ ReferencedSchema: 'sales', ReferencedTable: 'Customers', ReferenceType: 'FOREIGN KEY' }]
                  : [];
        const data = (await dataOf(getTableDependencies('Orders'))) as Record<string, unknown>;
        expect(data.dependsOn).toEqual([{ schema: 'sales', name: 'Customers', type: 'FOREIGN KEY' }]);
        expect(fakeDb.sqlTexts().join('\n')).toContain('SCHEMA_NAME(referenced.schema_id)');
    });

    it('listStoredProcedures reads all parameters in one query, without function return values', async () => {
        fakeDb.respond = (sql) =>
            sql.includes('sys.parameters')
                ? [{ ObjectId: 7, ParameterName: '@id', DataType: 'int', MaxLength: 4, IsOutput: false, HasDefaultValue: false }]
                : [
                      { ObjectId: 7, SchemaName: 'dbo', ProcedureName: 'GetOrder', Type: 'SQL_STORED_PROCEDURE' },
                      { ObjectId: 8, SchemaName: 'dbo', ProcedureName: 'NoArgs', Type: 'SQL_STORED_PROCEDURE' },
                  ];
        const data = (await dataOf(listStoredProcedures('dbo'))) as { name: string; parameters: unknown[] }[];
        expect(fakeDb.queries).toHaveLength(2);
        expect(fakeDb.queries[1].sql).toContain('p.parameter_id > 0');
        expect(data.map((p) => [p.name, p.parameters.length])).toEqual([
            ['GetOrder', 1],
            ['NoArgs', 0],
        ]);
    });
});
