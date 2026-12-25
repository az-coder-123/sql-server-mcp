import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

/** AGENTS.md 1.3 size limit: every source file stays under 250 lines. */
const LIMIT = 250;
const ROOT = join(__dirname, '..');
const DIRS = ['src', 'tests', 'scripts'];

function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
            return sourceFiles(path);
        }
        return /\.(ts|mjs|js)$/.test(name) ? [path] : [];
    });
}

describe('file size', () => {
    it(`keeps every source file under ${LIMIT} lines`, () => {
        const files = [...DIRS.flatMap((d) => sourceFiles(join(ROOT, d))), join(ROOT, 'rest-wrapper.js')];
        const oversized = files
            .map((file) => ({ file: relative(ROOT, file), lines: readFileSync(file, 'utf8').split('\n').length }))
            .filter(({ lines }) => lines >= LIMIT)
            .map(({ file, lines }) => `${file}: ${lines}`);
        expect(oversized).toEqual([]);
    });
});
