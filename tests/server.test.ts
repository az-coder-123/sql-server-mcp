import { readFileSync } from 'node:fs';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createMcpServer, SERVER_NAME, SERVER_VERSION } from '../src/server';
import { ADDITIVE_WRITE_TOOLS, DESTRUCTIVE_TOOLS } from '../src/toolAnnotations';

describe('MCP server (protocol level)', () => {
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    let tools: Awaited<ReturnType<Client['listTools']>>['tools'] = [];

    beforeAll(async () => {
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        await createMcpServer().connect(serverTransport);
        await client.connect(clientTransport);
        tools = (await client.listTools()).tools;
    });

    afterAll(async () => {
        await client.close();
    });

    it('reports server identity and usage instructions on initialize', () => {
        expect(client.getServerVersion()).toEqual({ name: SERVER_NAME, version: SERVER_VERSION });
        expect(client.getInstructions()).toMatch(/destructiveHint/);
        expect(client.getServerCapabilities()?.tools).toBeDefined();
    });

    it('lists every tool with a snake_case name, a description and an object input schema', () => {
        expect(tools.length).toBe(49);
        for (const tool of tools) {
            expect(tool.name).toMatch(/^[a-z][a-z0-9_]*$/);
            expect(tool.description?.length).toBeGreaterThan(0);
            expect(tool.inputSchema.type).toBe('object');
        }
    });

    it('annotates only known tools as writes (no typos in the annotation tables)', () => {
        const names = new Set(tools.map((t) => t.name));
        for (const name of [...Object.keys(DESTRUCTIVE_TOOLS), ...Object.keys(ADDITIVE_WRITE_TOOLS)]) {
            expect(names, `annotated tool ${name} is not registered`).toContain(name);
        }
    });

    it('marks destructive tools as such and every other tool as read-only', () => {
        for (const tool of tools) {
            const a = tool.annotations;
            expect(a, `${tool.name} has no annotations`).toBeDefined();
            expect(a?.openWorldHint).toBe(false);
            if (tool.name in DESTRUCTIVE_TOOLS) {
                expect(a).toMatchObject({ readOnlyHint: false, destructiveHint: true });
            } else if (tool.name in ADDITIVE_WRITE_TOOLS) {
                expect(a).toMatchObject({ readOnlyHint: false, destructiveHint: false });
            } else {
                expect(a?.readOnlyHint, `${tool.name} should be read-only`).toBe(true);
            }
        }
    });

    it('documents exactly the registered tools in the README tool tables', () => {
        const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
        const section = readme.slice(readme.indexOf('## Available Tools'), readme.indexOf('## Quick Start'));
        const documented = new Set([...section.matchAll(/^\| `([a-z_]+)`/gm)].map((m) => m[1]));
        expect([...documented].sort()).toEqual(tools.map((t) => t.name).sort());
        expect(readme).toContain(`**${tools.length} built-in tools**`);
    });

    it('returns a protocol-level error for an unknown tool', async () => {
        const result = await client.callTool({ name: 'no_such_tool', arguments: {} });
        expect(result.isError).toBe(true);
    });
});
