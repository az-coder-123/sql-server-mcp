import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb } from './helpers/fakeDb';

vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);

import { generateApiDocumentation } from '../src/tools/apiDocumentationTools';
import { generateSchemaDocumentation } from '../src/tools/documentationTools';
import type { SchemaDocumentation, ToolSuccess } from '../src/types';

beforeEach(() => fakeDb.reset());

function route(handlers: [RegExp, Record<string, unknown>[]][]) {
    fakeDb.respond = (sql) => handlers.find(([pattern]) => pattern.test(sql))?.[1] ?? [];
}

const catalog: [RegExp, Record<string, unknown>[]][] = [
    [/FROM sys\.schemas\s+WHERE/, [{ name: 'dbo' }]],
    [/AS tableName/, [{ tableName: 'Orders' }]],
    [/AS rowEstimate/, [{ description: 'Customer orders', rowEstimate: 42, lastModified: new Date(Date.UTC(2026, 0, 1)) }]],
    [/AS \[column\]/, [
        { column: 'Id', type: 'INT', maxLength: 4, isNullable: false, isPrimaryKey: true, isForeignKey: false, defaultValue: null, description: null },
        { column: 'CustomerId', type: 'INT', maxLength: 4, isNullable: true, isPrimaryKey: false, isForeignKey: true, defaultValue: null, description: 'Buyer' },
    ]],
    [/sys\.indexes i\s+WHERE/, [{ name: 'PK_Orders' }]],
    [/sys\.objects o/, [{ name: 'CK_Orders_Total' }]],
    [/AS fk_name/, [{ fk_name: 'FK_Orders_Customers', fk_col: 'CustomerId', ref_schema: 'dbo', ref_table: 'Customers', ref_col: 'Id' }]],
    [/AS viewName/, [{ viewName: 'vOrders', definition: 'CREATE VIEW vOrders AS SELECT 1' }]],
    [/AS refTable/, [{ refTable: 'dbo.Orders' }]],
];

describe('generateSchemaDocumentation', () => {
    it('documents one schema with bound @schema, PK/FK flags and views', async () => {
        route(catalog);
        const result = await generateSchemaDocumentation('dbo');
        const doc = (result as ToolSuccess).data as SchemaDocumentation;

        expect(fakeDb.queries[0].inputs).toEqual({ schema: 'dbo' });
        const [table] = doc.tables;
        expect(table).toMatchObject({ description: 'Customer orders', rowEstimate: 42, indexes: ['PK_Orders'], constraints: ['CK_Orders_Total'] });
        expect(table.columns.map((c) => [c.name, c.isPrimaryKey, c.isForeignKey, c.isNullable])).toEqual([
            ['Id', true, false, false],
            ['CustomerId', false, true, true],
        ]);
        expect(table.columns[1].description).toBe('Buyer');
        expect(doc.views[0].referencedTables).toEqual(['dbo.Orders']);
    });

    it('queries valid catalog columns and constraint types', async () => {
        route(catalog);
        await generateSchemaDocumentation('dbo');
        const sql = fakeDb.sqlTexts().join('\n');
        // sys.schemas has no modify_date; check constraints are type 'C', not 'CK'.
        expect(sql).not.toMatch(/s\.modify_date/);
        expect(sql).toContain("o.type IN ('PK', 'UQ', 'C', 'D')");
    });

    it('lists dbo among all user schemas and skips views on request', async () => {
        route(catalog);
        const result = await generateSchemaDocumentation(undefined, false);
        const docs = (result as ToolSuccess).data as SchemaDocumentation[];
        expect(fakeDb.sqlTexts()[0]).toContain('schema_id NOT IN (2, 3, 4) AND schema_id < 16384');
        expect(docs[0].views).toEqual([]);
        expect(fakeDb.sqlTexts().some((sql) => sql.includes('AS viewName'))).toBe(false);
    });

    it('reports an unknown schema', async () => {
        const result = await generateSchemaDocumentation('nope');
        expect(result.success).toBe(false);
        expect(result.success === false && result.error.errorCode).toBe('SCHEMA_NOT_FOUND');
    });
});

describe('generateApiDocumentation procedure filter', () => {
    it('skips only sp_ procedures (LIKE treats a bare _ as a wildcard)', async () => {
        await generateApiDocumentation();
        expect(fakeDb.sqlTexts().find((sql) => sql.includes('sys.procedures'))).toContain("NOT LIKE 'sp[_]%'");
    });
});
