import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb, sqlError } from './helpers/fakeDb';

vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);

import { generateApiDocumentation, jsonSchemaType } from '../src/tools/apiDocumentationTools';
import type { APIDocumentation, ToolSuccess } from '../src/types';

beforeEach(() => fakeDb.reset());

function route(handlers: [RegExp, Record<string, unknown>[] | Error][]) {
    fakeDb.respond = (sql) => handlers.find(([pattern]) => pattern.test(sql))?.[1] ?? [];
}

async function generate(...args: Parameters<typeof generateApiDocumentation>): Promise<APIDocumentation> {
    const result = await generateApiDocumentation(...args);
    expect(result.success).toBe(true);
    return (result as ToolSuccess).data as APIDocumentation;
}

describe('jsonSchemaType', () => {
    it.each([
        ['INT', 'integer'],
        ['BIGINT', 'integer'],
        ['BIT', 'boolean'],
        ['DECIMAL(10,2)', 'number'],
        ['money', 'number'],
        ['NVARCHAR(50)', 'string'],
        ['DATETIME2', 'string'],
        ['UNIQUEIDENTIFIER', 'string'],
    ])('%s -> %s', (sqlType, expected) => {
        expect(jsonSchemaType(sqlType)).toBe(expected);
    });
});

describe('generateApiDocumentation', () => {
    const columns = [
        { columnName: 'Id', dataType: 'INT', isNullable: false, hasDefault: false, isGenerated: true },
        { columnName: 'Name', dataType: 'NVARCHAR(50)', isNullable: false, hasDefault: false, isGenerated: false },
        { columnName: 'Price', dataType: 'DECIMAL(10,2)', isNullable: true, hasDefault: false, isGenerated: false },
        { columnName: 'CreatedAt', dataType: 'DATETIME2', isNullable: false, hasDefault: true, isGenerated: false },
    ];

    it('builds CRUD endpoints with writable fields and required NOT NULL columns', async () => {
        route([
            [/FROM sys\.tables/, [{ tableName: 'Order_Items' }]],
            [/is_primary_key = 1/, [{ pkColumn: 'Id' }]],
            [/default_object_id/, columns],
        ]);
        const doc = await generate('sales', '/api', false);

        expect(doc.title).toBe('sales API Documentation');
        expect(doc.endpoints.map((e) => `${e.method} ${e.path}`)).toEqual([
            'GET /api/order-items',
            'GET /api/order-items/{Id}',
            'POST /api/order-items',
            'PUT /api/order-items/{Id}',
            'DELETE /api/order-items/{Id}',
        ]);
        const create = doc.endpoints.find((e) => e.method === 'POST')!.requestBody!.schema as {
            properties: Record<string, { type: string }>;
            required: string[];
        };
        expect(create.properties).toEqual({
            Name: { type: 'string' },
            Price: { type: 'number' },
            CreatedAt: { type: 'string' },
        });
        expect(create.required).toEqual(['Name']);
        expect(fakeDb.sqlTexts().some((sql) => /sys\.procedures/.test(sql))).toBe(false);
    });

    it('falls back to "id" when a table has no primary key', async () => {
        route([[/FROM sys\.tables/, [{ tableName: 'Logs' }]]]);
        const doc = await generate(undefined, undefined, false);
        expect(doc.baseUrl).toBe('/api/v1');
        expect(doc.endpoints[1].path).toBe('/api/v1/logs/{id}');
    });

    it('documents procedures, skipping output parameters', async () => {
        route([
            [/sys\.procedures/, [{ procedureName: 'usp_Get_Orders' }]],
            [/sys\.parameters/, [
                { paramName: '@CustomerId', dataType: 'INT', isOutput: false, hasDefault: false },
                { paramName: '@Since', dataType: 'DATETIME', isOutput: false, hasDefault: true },
                { paramName: '@Total', dataType: 'INT', isOutput: true, hasDefault: false },
            ]],
        ]);
        const doc = await generate();
        const proc = doc.endpoints.find((e) => e.tags.includes('Procedures'))!;

        expect(proc.path).toBe('/api/v1/usp-get-orders');
        expect(proc.parameters).toEqual([expect.objectContaining({ name: 'CustomerId', required: true, type: 'integer' })]);
        const body = proc.requestBody!.schema as { properties: Record<string, unknown>; required: string[] };
        expect(Object.keys(body.properties)).toEqual(['CustomerId', 'Since']);
        expect(body.required).toEqual(['CustomerId']);
    });

    it('uses no request body for a single-parameter procedure', async () => {
        route([
            [/sys\.procedures/, [{ procedureName: 'usp_One' }]],
            [/sys\.parameters/, [{ paramName: '@Id', dataType: 'INT', isOutput: false, hasDefault: false }]],
        ]);
        const doc = await generate();
        expect(doc.endpoints[0].requestBody).toBeNull();
    });

    it('maps database errors', async () => {
        fakeDb.respond = () => sqlError(229, 'permission denied');
        expect((await generateApiDocumentation()).success).toBe(false);
    });
});
