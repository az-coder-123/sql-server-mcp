import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb, sqlError } from './helpers/fakeDb';
import { TOOL_ARGS as ARGS } from './helpers/toolArgs';

vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);

import { invalidateCache } from '../src/cache/schemaCache';
import { createMcpServer } from '../src/server';


/**
 * Tools whose queries always return exactly one row on a real server, so an empty
 * result cannot happen; their success paths are tested with realistic rows elsewhere.
 */
const ALWAYS_ONE_ROW: Record<string, string> = {
    analyze_table: 'SELECT COUNT(*) always returns one row',
    get_server_info: 'SERVERPROPERTY always returns one row',
    create_database: 'the database exists right after CREATE DATABASE succeeds',
};

const client = new Client({ name: 'sweep', version: '0' });
let toolNames: string[] = [];

beforeAll(async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await createMcpServer().connect(serverTransport);
    await client.connect(clientTransport);
    toolNames = (await client.listTools()).tools.map((t) => t.name);
});

afterAll(async () => {
    await client.close();
});

beforeEach(() => {
    fakeDb.reset();
    invalidateCache();
});

function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
    const content = result.content as { type: string; text: string }[];
    expect(content[0]?.type).toBe('text');
    return content[0].text;
}

describe('tool sweep through the MCP client', () => {
    it('has valid arguments for every registered tool', () => {
        expect(Object.keys(ARGS).sort()).toEqual([...toolNames].sort());
    });

    it.each(Object.keys(ARGS))('%s maps a database error to a structured tool error', async (name) => {
        fakeDb.respond = () => sqlError(208, "Invalid object name 'dbo.Orders'.");
        const result = await client.callTool({ name, arguments: ARGS[name] });
        const text = textOf(result);
        if (name === 'clear_cache' || name === 'create_migration_scripts') {
            // These tools never touch the database.
            expect(fakeDb.queries).toHaveLength(0);
            expect(result.isError).toBeFalsy();
            return;
        }
        expect(result.isError).toBe(true);
        const error = JSON.parse(text);
        // SQL errors keep the server's error number; tool-level checks use a string code.
        expect(['number', 'string']).toContain(typeof error.errorCode);
        expect(error.message).toEqual(expect.any(String));
        expect(error.suggestion).toEqual(expect.any(String));
    });

    it.each(Object.keys(ARGS).filter((n) => !(n in ALWAYS_ONE_ROW)))(
        '%s returns a result (not a crash) when every query is empty',
        async (name) => {
            const result = await client.callTool({ name, arguments: ARGS[name] });
            const text = textOf(result);
            if (name === 'clear_cache') {
                expect(text).toMatch(/cache cleared/i);
                return;
            }
            // Empty databases are normal: tools answer with data or a "not found" error, never a crash.
            const parsed = JSON.parse(text);
            expect(parsed).toBeTypeOf('object');
            if (result.isError) {
                // errorCode 0 means a non-SQL exception (e.g. a TypeError on an empty result) was caught.
                expect(parsed.errorCode, `${name} crashed: ${parsed.message}`).not.toBe(0);
            }
        }
    );
});
