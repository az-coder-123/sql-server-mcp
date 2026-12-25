import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb } from './helpers/fakeDb';

vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);

import { analyzeNormalizationLevel, detectCircularDependencies } from '../src/tools/designAnalysisTools';
import { findForeignKeyCycles, ForeignKeyEdge } from '../src/tools/foreignKeyCycles';
import type { ToolSuccess } from '../src/types';

beforeEach(() => fakeDb.reset());

const edge = (parent: string, referenced: string, name = `FK_${parent}_${referenced}`): ForeignKeyEdge => ({
    parentSchema: 'dbo',
    parentTable: parent,
    referencedSchema: 'dbo',
    referencedTable: referenced,
    constraintName: name,
});

describe('findForeignKeyCycles', () => {
    it('finds no cycle in a chain', () => {
        expect(findForeignKeyCycles([edge('OrderItems', 'Orders'), edge('Orders', 'Customers')])).toEqual([]);
    });

    it('groups the tables of a cycle and its foreign keys, leaving tables outside it', () => {
        const cycles = findForeignKeyCycles([edge('A', 'B'), edge('B', 'C'), edge('C', 'A'), edge('D', 'A')]);
        expect(cycles).toEqual([{ tables: ['dbo.A', 'dbo.B', 'dbo.C'], constraints: ['FK_A_B', 'FK_B_C', 'FK_C_A'] }]);
    });

    it('reports a self-reference and counts a multi-column key once', () => {
        const cycles = findForeignKeyCycles([edge('Employees', 'Employees', 'FK_Manager'), edge('Employees', 'Employees', 'FK_Manager')]);
        expect(cycles).toEqual([{ tables: ['dbo.Employees'], constraints: ['FK_Manager'] }]);
    });

    it('keeps tables of different schemas apart', () => {
        const other = { ...edge('A', 'B'), referencedSchema: 'audit' };
        expect(findForeignKeyCycles([other, edge('B', 'A')])).toEqual([]);
    });
});

describe('detectCircularDependencies', () => {
    it('reports no cycle when foreign keys only form a chain', async () => {
        fakeDb.respond = () => [
            { ...edge('OrderItems', 'Orders'), parentColumn: 'OrderId', referencedColumn: 'Id' },
            { ...edge('Orders', 'Customers'), parentColumn: 'CustomerId', referencedColumn: 'Id' },
        ];
        const data = ((await detectCircularDependencies('dbo')) as ToolSuccess).data as Record<string, unknown>;
        expect(data.hasCircularDependencies).toBe(false);
        expect(data.allRelationships).toHaveLength(2);
    });

    it('reports a two-table cycle', async () => {
        fakeDb.respond = () => [edge('A', 'B'), edge('B', 'A')];
        const data = ((await detectCircularDependencies('dbo')) as ToolSuccess).data as Record<string, unknown>;
        expect(data.hasCircularDependencies).toBe(true);
        expect(data.circularDependencies).toEqual([{ tables: ['dbo.A', 'dbo.B'], constraints: ['FK_A_B', 'FK_B_A'] }]);
    });
});

describe('analyzeNormalizationLevel', () => {
    it('reads key column names by column id and matches "_A" literally', async () => {
        await analyzeNormalizationLevel('dbo');
        const sql = fakeDb.sqlTexts().join('\n');
        expect(sql).toContain('ic.column_id = c.column_id');
        expect(sql).not.toContain('COL_NAME(ic.object_id, ic.key_ordinal)');
        expect(sql).toContain("LIKE '%[_]A'");
    });

    it('scores tables, flags repeating groups and survives a table without columns', async () => {
        fakeDb.respond = (sql) =>
            sql.includes('potentialRepeatingColumns')
                ? [{ tableName: 'Wide', potentialRepeatingColumns: 'Phone1, Phone2, Phone3' }]
                : sql.includes('largeTextColumns')
                  ? [
                        { tableName: 'Wide', columnCount: 40, nullableColumns: 30, stringColumns: 10, largeTextColumns: 3 },
                        { tableName: 'Empty', columnCount: 0, nullableColumns: 0, stringColumns: 0, largeTextColumns: 0 },
                    ]
                  : [];
        const data = ((await analyzeNormalizationLevel('dbo')) as ToolSuccess).data as { analysis: Record<string, unknown>[] };
        expect(data.analysis[0]).toMatchObject({ tableName: 'Wide', normalizationScore: 45, status: 'Needs Review' });
        expect(data.analysis[0].issues).toHaveLength(4);
        expect(data.analysis[1]).toMatchObject({ tableName: 'Empty', normalizationScore: 100, status: 'Good' });
    });
});
