import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb, sqlError } from './helpers/fakeDb';

vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);

import { comparableExpression, getColumnDistribution } from '../src/tools/columnTools';
import { validateDataIntegrity } from '../src/tools/dataIntegrityTools';
import { getDataProfile } from '../src/tools/dataProfileTools';
import type { ColumnDistribution, ComprehensiveDataProfile, DataIntegrityReport, ToolSuccess } from '../src/types';

beforeEach(() => fakeDb.reset());

/** Routes each query to the first handler whose pattern matches its SQL. */
function route(handlers: [RegExp, Record<string, unknown>[] | Error][]) {
    fakeDb.respond = (sql) => handlers.find(([pattern]) => pattern.test(sql))?.[1] ?? [];
}

describe('comparableExpression', () => {
    it.each([
        ['text', 'CAST([c] AS VARCHAR(MAX))'],
        ['ntext', 'CAST([c] AS NVARCHAR(MAX))'],
        ['xml', 'CAST([c] AS NVARCHAR(MAX))'],
        ['image', 'CAST([c] AS VARBINARY(MAX))'],
        ['geography', '[c].STAsText()'],
        ['geometry', '[c].STAsText()'],
        ['hierarchyid', '[c].ToString()'],
        ['nvarchar', '[c]'],
    ])('%s -> %s', (type, expected) => {
        expect(comparableExpression('[c]', type)).toBe(expected);
    });
});

describe('getColumnDistribution', () => {
    it('reports a missing column without querying the table', async () => {
        const result = await getColumnDistribution('Orders', 'Nope');
        expect(result.success).toBe(false);
        expect(fakeDb.queries).toHaveLength(1);
    });

    it('quotes identifiers and computes numeric statistics', async () => {
        route([
            [/sys\.columns/, [{ DataType: 'int' }]],
            [/COUNT\(DISTINCT/, [{ TotalRows: 10, NullCount: 2, DistinctCount: 4 }]],
            [/TOP \(@topN\)/, [{ Value: 7, Count: 5 }]],
            [/STDEV/, [{ Min: 1, Max: 9, Avg: 4.5, StdDev: 2, Median: 4 }]],
        ]);
        const result = (await getColumnDistribution('Order]s', 'Qty', 'sales', 5)) as ToolSuccess;
        const data = result.data as ColumnDistribution;

        expect(data.nullPercentage).toBe(20);
        expect(data.topValues).toEqual([{ value: '7', count: 5 }]);
        expect(data.numericStats).toEqual({ min: 1, max: 9, avg: 4.5, median: 4, stdDev: 2 });
        expect(data.stringStats).toBeNull();
        const tableSql = fakeDb.sqlTexts().slice(1);
        expect(tableSql.every((sql) => sql.includes('[sales].[Order]]s]') && sql.includes('[Qty]'))).toBe(true);
        expect(fakeDb.queries[2].inputs.topN).toBe(5);
    });

    it('detects string patterns and casts ntext for comparison', async () => {
        route([
            [/sys\.columns/, [{ DataType: 'ntext' }]],
            [/COUNT\(DISTINCT/, [{ TotalRows: 0, NullCount: 0, DistinctCount: 4 }]],
            [/EmailCount/, [{ AvgLength: 10, MaxLength: 20, MinLength: 3, EmailCount: 2, PhoneCount: 0, UuidCount: 1 }]],
        ]);
        const data = ((await getColumnDistribution('Orders', 'Notes')) as ToolSuccess).data as ColumnDistribution;

        expect(data.nullPercentage).toBe(0);
        expect(data.stringStats?.patternMatches).toEqual([
            { pattern: 'EMAIL', count: 2, percentage: 50 },
            { pattern: 'UUID', count: 1, percentage: 25 },
        ]);
        expect(fakeDb.sqlTexts()[1]).toContain('COUNT(DISTINCT CAST([Notes] AS NVARCHAR(MAX)))');
    });

    it('maps database errors', async () => {
        fakeDb.respond = () => sqlError(229, 'permission denied');
        expect((await getColumnDistribution('Orders', 'Qty')).success).toBe(false);
    });
});

describe('getDataProfile', () => {
    it('profiles each column and scores quality', async () => {
        route([
            [/SELECT 1 AS \[Exists\]/, [{ Exists: 1 }]],
            [/allocation_units/, [{ RowCount: 10, DataSizeMB: 1.5, CreatedAt: null, LastModified: null }]],
            [/COUNT\(\*\) AS ColumnCount/, [{ ColumnCount: 2 }]],
            [/c\.name AS ColumnName/, [{ ColumnName: 'Qty' }, { ColumnName: 'Email' }]],
            [/c\.name = @column/, [{ DataType: 'int' }]],
            [/COUNT\(DISTINCT/, [{ TotalRows: 10, NullCount: 5, DistinctCount: 10 }]],
            [/STDEV/, [{ Min: 1, Max: 100, Avg: 10, StdDev: 5, Median: 8 }]],
            [/OutlierValue/, [{ OutlierValue: '100' }]],
        ]);
        const profile = ((await getDataProfile('Orders')) as ToolSuccess).data as ComprehensiveDataProfile;

        expect(profile.overview).toMatchObject({ rowCount: 10, dataSizeMB: 1.5, columnCount: 2 });
        expect(profile.columnProfiles).toHaveLength(2);
        expect(profile.columnProfiles[0].outliers).toEqual(['100']);
        expect(profile.dataQualityMetrics.completenessScore).toBe(50);
        expect(profile.dataQualityMetrics.issues[0]).toMatch(/completeness/);
        const outlierSql = fakeDb.sqlTexts().find((sql) => sql.includes('OutlierValue'))!;
        expect(outlierSql).toContain('FROM [dbo].[Orders]');
        expect(outlierSql).toContain('[Qty] < @lowerBound');
    });

    it('analyses string patterns and survives an empty table', async () => {
        route([
            [/SELECT 1 AS \[Exists\]/, [{ Exists: 1 }]],
            [/c\.name AS ColumnName/, [{ ColumnName: 'Email' }]],
            [/c\.name = @column/, [{ DataType: 'nvarchar' }]],
            [/AS Pattern/, [{ Pattern: 'Email', Count: 3 }]],
        ]);
        const profile = ((await getDataProfile('Orders')) as ToolSuccess).data as ComprehensiveDataProfile;

        expect(profile.overview).toEqual({ rowCount: 0, dataSizeMB: 0, columnCount: 0, createdAt: null, lastModified: null });
        expect(profile.columnProfiles[0].patternAnalysis).toEqual({ commonPatterns: ['Email'], patternCounts: { Email: 3 } });
        expect(Number.isNaN(profile.dataQualityMetrics.consistencyScore)).toBe(false);
    });

    it('reports a missing table', async () => {
        expect((await getDataProfile('Nope')).success).toBe(false);
    });
});

describe('validateDataIntegrity', () => {
    const columns = [
        { Name: 'Id', TypeName: 'int', IsNullable: false, IsIdentity: true, IsComputed: false },
        { Name: 'CustomerId', TypeName: 'int', IsNullable: true, IsIdentity: false, IsComputed: false },
        { Name: 'Notes', TypeName: 'ntext', IsNullable: true, IsIdentity: false, IsComputed: false },
    ];

    it('reports a missing table', async () => {
        const result = await validateDataIntegrity('Nope');
        expect(result.success).toBe(false);
        expect(fakeDb.queries[0].inputs.objectName).toBe('[dbo].[Nope]');
    });

    it('finds orphans, duplicates and NULLs with quoted identifiers', async () => {
        route([
            [/FROM sys\.columns c\s+WHERE/, columns],
            [/is_not_trusted/, [
                { ConstraintName: 'FK_A', ParentColumn: 'CustomerId', ReferencedSchema: 'dbo', ReferencedTable: 'Customers', ReferencedColumn: 'Id' },
                { ConstraintName: 'FK_B', ParentColumn: 'CustomerId', ReferencedSchema: 'dbo', ReferencedTable: 'Other', ReferencedColumn: 'Id' },
            ]],
            [/OrphanCount[\s\S]*\[Customers\]/, [{ OrphanCount: 3 }]],
            [/DISTINCT TOP \(5\)/, [{ Value: '42' }]],
            [/ExtraRows/, [{ ExtraRows: 4 }]],
            [/_copies/, [{ CustomerId: 1, _copies: 3 }]],
            [/AS \[n0\]/, [{ n0: 7, n1: 0 }]],
        ]);
        const report = ((await validateDataIntegrity('Orders', 'sales')) as ToolSuccess).data as DataIntegrityReport;

        expect(report.foreignKeyViolations).toEqual([
            { constraintName: 'FK_A', column: 'CustomerId', referencedTable: 'dbo.Customers', referencedColumn: 'Id', orphanCount: 3, sampleValues: ['42'] },
        ]);
        expect(report.duplicateRecords).toEqual([{ columns: ['CustomerId'], duplicateCount: 4, sampleRows: [{ CustomerId: 1, _copies: 3 }] }]);
        expect(report.nullViolations).toEqual([{ columnName: 'CustomerId', constraintType: 'NULLABLE', actualNullCount: 7 }]);
        expect(report.integrityScore).toBe(85);
        expect(report.recommendations).toHaveLength(3);

        const orphanSql = fakeDb.sqlTexts().find((sql) => sql.includes('OrphanCount'))!;
        expect(orphanSql).toContain('FROM [sales].[Orders] c');
        expect(orphanSql).toContain('r.[Id] = c.[CustomerId]');
    });

    it('skips every check when disabled and reports a clean table', async () => {
        route([[/FROM sys\.columns c\s+WHERE/, columns]]);
        const report = ((await validateDataIntegrity('Orders', undefined, false, false, false)) as ToolSuccess)
            .data as DataIntegrityReport;
        expect(report.integrityScore).toBe(100);
        expect(report.recommendations).toEqual(['No data integrity issues detected.']);
        expect(fakeDb.queries).toHaveLength(1);
    });

    it('does not scan when no column qualifies', async () => {
        route([[/FROM sys\.columns c\s+WHERE/, [columns[0]]]]);
        const report = ((await validateDataIntegrity('Orders', undefined, false)) as ToolSuccess).data as DataIntegrityReport;
        expect(report.duplicateRecords).toEqual([]);
        expect(report.nullViolations).toEqual([]);
        expect(fakeDb.queries).toHaveLength(1);
    });

    it('maps database errors', async () => {
        fakeDb.respond = () => sqlError(229, 'permission denied');
        expect((await validateDataIntegrity('Orders')).success).toBe(false);
    });
});
