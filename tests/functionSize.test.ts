import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * AGENTS.md 1.3 size limit: a function spans at most 50 lines, from its first line to its
 * closing brace. Tests are not checked: describe() callbacks are grouping blocks.
 */
const LIMIT = 50;
const ROOT = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
            return sourceFiles(path);
        }
        return /\.(ts|mjs|js)$/.test(name) ? [path] : [];
    });
}

function longFunctions(file: string): string[] {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const lineOf = (pos: number) => source.getLineAndCharacterOfPosition(pos).line;
    const found: string[] = [];
    const visit = (node: ts.Node) => {
        if (ts.isFunctionLike(node) && 'body' in node && node.body) {
            const lines = lineOf(node.end) - lineOf(node.getStart(source)) + 1;
            if (lines > LIMIT) {
                found.push(`${relative(ROOT, file)}:${lineOf(node.getStart(source)) + 1} (${lines} lines)`);
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return found;
}

describe('function size', () => {
    const files = [
        ...sourceFiles(join(ROOT, 'src')),
        ...sourceFiles(join(ROOT, 'scripts')),
        join(ROOT, 'rest-wrapper.js'),
        join(ROOT, 'example-integration.js'),
    ];

    it('checks the server sources', () => {
        expect(files.length).toBeGreaterThan(50);
    });

    it(`keeps every function at ${LIMIT} lines or fewer`, () => {
        expect(files.flatMap(longFunctions)).toEqual([]);
    });
});
