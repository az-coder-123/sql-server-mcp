import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb } from './helpers/fakeDb';
import { TOOL_ARGS } from './helpers/toolArgs';
import { universalRows } from './helpers/universalRow';

vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);

import { invalidateCache } from '../src/cache/schemaCache';
import { createMcpServer } from '../src/server';
import { maskSql } from '../src/utils/sqlValidator';

/**
 * Tools whose happy path needs a precondition the universal rows cannot express;
 * each is covered by a dedicated test file instead.
 */
const NEEDS_SPECIFIC_DATA: Record<string, string> = {
    create_database: 'requires the name to be absent first, then present (tests/sqlInjection.test.ts)',
};

/** @names a query uses but neither binds nor declares (an unbound one fails on a real server). */
function unboundParameters(sql: string, inputs: Record<string, unknown>): string[] {
    const code = maskSql(sql).masked ?? sql;
    const declared = new Set([...code.matchAll(/\bDECLARE\s+@(\w+)/gi)].map((m) => m[1].toLowerCase()));
    const bound = new Set(Object.keys(inputs).map((k) => k.toLowerCase()));
    return [...code.matchAll(/(?<![@\w])@(\w+)/g)]
        .map((m) => m[1])
        .filter((name) => !declared.has(name.toLowerCase()) && !bound.has(name.toLowerCase()));
}

const client = new Client({ name: 'happy-path', version: '0' });

beforeAll(async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await createMcpServer().connect(serverTransport);
    await client.connect(clientTransport);
});

afterAll(async () => {
    await client.close();
});

beforeEach(() => {
    fakeDb.reset();
    invalidateCache();
    fakeDb.respond = () => universalRows(2);
});

describe('tool happy paths with data present', () => {
    it.each(Object.keys(TOOL_ARGS).filter((n) => !(n in NEEDS_SPECIFIC_DATA)))('%s succeeds', async (name) => {
        const result = await client.callTool({ name, arguments: TOOL_ARGS[name] });
        const text = (result.content as { text: string }[])[0].text;
        expect(result.isError, `${name} failed: ${text.slice(0, 300)}`).toBeFalsy();
        if (name !== 'clear_cache') {
            expect(() => JSON.parse(text)).not.toThrow();
        }
        for (const { sql, inputs } of fakeDb.queries) {
            expect(unboundParameters(sql, inputs), `${name} sends unbound parameters in:\n${sql}`).toEqual([]);
        }
    });
});
