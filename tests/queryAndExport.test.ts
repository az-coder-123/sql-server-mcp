import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb, sqlError } from './helpers/fakeDb';

vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);

import { exportTableData } from '../src/tools/exportTools';
import { executeReadQuery } from '../src/tools/queryTools';
import { serializeRow, serializeValue } from '../src/utils/serialize';

beforeEach(() => {
    fakeDb.reset();
});

/** A recordset carrying mssql's column metadata. */
function withColumns(rows: Record<string, unknown>[], columns: string[]) {
    const recordset = Object.assign([...rows], { columns: Object.fromEntries(columns.map((c) => [c, {}])) });
    return { recordset };
}

describe('serialize', () => {
    class Geography {
        toString() {
            return 'POINT (105.8 21.0)';
        }
    }

    it('converts mssql types to JSON-safe values', () => {
        expect(serializeValue(null)).toBeNull();
        expect(serializeValue(undefined)).toBeUndefined();
        expect(serializeValue(Buffer.from([0xde, 0xad]))).toBe('0xdead');
        expect(serializeValue(new Date('2026-01-02T03:04:05Z'))).toBe('2026-01-02T03:04:05.000Z');
        expect(serializeValue(12345678901234567890n)).toBe('12345678901234567890');
        expect(serializeValue(new Geography())).toBe('POINT (105.8 21.0)');
        expect(serializeValue({ a: 1 })).toEqual({ a: 1 });
        expect(serializeValue([1, 2])).toEqual([1, 2]);
        expect(serializeValue('text')).toBe('text');
    });

    it('serializes every value of a row', () => {
        expect(serializeRow({ id: 1n, at: new Date(0) })).toEqual({ id: '1', at: '1970-01-01T00:00:00.000Z' });
    });
});

describe('executeReadQuery', () => {
    it('rejects invalid queries before touching the database', async () => {
        const result = await executeReadQuery('DELETE FROM dbo.Orders');
        expect(result.error?.errorCode).toBe('VALIDATION_ERROR');
        expect(result.error?.originalQuery).toBe('DELETE FROM dbo.Orders');
        expect(fakeDb.queries).toHaveLength(0);
    });

    it('runs the row-limited query and returns columns from metadata', async () => {
        fakeDb.respond = () => withColumns([{ Id: 1, At: new Date(0) }], ['Id', 'At']);
        const result = await executeReadQuery('SELECT Id, At FROM dbo.Orders');
        expect(fakeDb.sqlTexts()).toEqual(['SELECT TOP 100 Id, At FROM dbo.Orders']);
        expect(result.data).toEqual({
            columns: ['Id', 'At'],
            rows: [{ Id: 1, At: '1970-01-01T00:00:00.000Z' }],
            rowCount: 1,
            truncated: false,
        });
    });

    it('derives columns from the first row without metadata, or none for an empty result', async () => {
        fakeDb.respond = () => [{ a: 1, b: 2 }];
        expect((await executeReadQuery('SELECT a, b FROM t')).data).toMatchObject({ columns: ['a', 'b'] });

        fakeDb.respond = () => [];
        expect((await executeReadQuery('SELECT a FROM t')).data).toMatchObject({ columns: [], rowCount: 0 });
    });

    it('truncates to the largest prefix that fits the payload limit and warns', async () => {
        const rows = Array.from({ length: 50 }, (_, i) => ({ id: i, text: 'x'.repeat(20) }));
        fakeDb.respond = () => rows;
        fakeDb.config.payloadMaxBytes = 300;
        const result = await executeReadQuery('SELECT id, text FROM t');
        const data = result.data as { rows: unknown[]; truncated: boolean; warning: string; rowCount: number };
        expect(data.truncated).toBe(true);
        expect(data.warning).toMatch(/truncated/i);
        expect(Buffer.byteLength(JSON.stringify(data.rows))).toBeLessThanOrEqual(300);
        expect(Buffer.byteLength(JSON.stringify(rows.slice(0, data.rowCount + 1)))).toBeGreaterThan(300);
    });

    it('maps database errors and echoes the original query', async () => {
        fakeDb.respond = () => sqlError(207, "Invalid column name 'x'.");
        const result = await executeReadQuery('SELECT x FROM t');
        expect(result.error).toMatchObject({ errorCode: 207, originalQuery: 'SELECT x FROM t' });
        expect(result.error?.suggestion).toMatch(/describe_table/);
    });
});

describe('exportTableData', () => {
    it('exports CSV with RFC 4180 quoting, including the header and CR', async () => {
        fakeDb.respond = () =>
            withColumns(
                [
                    { 'Name, full': 'Ann "A"', Note: 'line1\r\nline2', Empty: null },
                    { 'Name, full': 'Bob', Note: 'plain', Empty: undefined },
                ],
                ['Name, full', 'Note', 'Empty']
            );
        const result = await exportTableData('Customers', 'csv');
        expect((result.data as { data: string }).data).toBe(
            '"Name, full",Note,Empty\n"Ann ""A""","line1\r\nline2",\nBob,plain,'
        );
        expect(result.data).toMatchObject({ schema: 'dbo', table: 'Customers', format: 'csv', rowCount: 2 });
    });

    it('exports JSON with serialized values and columns from the first row', async () => {
        fakeDb.respond = () => [{ id: 5n }];
        const result = await exportTableData('T', 'json', 'sales');
        expect(JSON.parse((result.data as { data: string }).data)).toEqual([{ id: '5' }]);
        expect(fakeDb.sqlTexts()[0]).toBe(
            'SELECT * FROM [sales].[T] ORDER BY (SELECT NULL) OFFSET 0 ROWS FETCH NEXT 1000 ROWS ONLY'
        );
    });

    it('quotes identifiers and clamps the row limit', async () => {
        fakeDb.respond = () => [{ a: 1 }];
        await exportTableData('Or]ders', 'json', 'd]bo', undefined, 10_000_000);
        expect(fakeDb.sqlTexts()[0]).toBe(
            'SELECT * FROM [d]]bo].[Or]]ders] ORDER BY (SELECT NULL) OFFSET 0 ROWS FETCH NEXT 100000 ROWS ONLY'
        );
    });

    it('keeps the row limit when the WHERE clause ends with a line comment', async () => {
        fakeDb.respond = () => [{ a: 1 }];
        await exportTableData('T', 'json', undefined, 'Status = 1 --', 10);
        const sql = fakeDb.sqlTexts()[0];
        expect(sql).toBe('SELECT * FROM [dbo].[T] WHERE (Status = 1 --)\n ORDER BY (SELECT NULL) OFFSET 0 ROWS FETCH NEXT 10 ROWS ONLY');
        // The FETCH clause starts on its own line, outside the comment.
        expect(sql.split('\n')[1]).toMatch(/FETCH NEXT 10 ROWS ONLY$/);
    });

    it('rejects a WHERE clause that smuggles a statement', async () => {
        const result = await exportTableData('T', 'csv', undefined, "1=1 BACKUP DATABASE x TO DISK='y'");
        expect(result.error?.errorCode).toBe('INVALID_WHERE_CLAUSE');
        expect(fakeDb.queries).toHaveLength(0);
    });

    it('reports NO_DATA for an empty result and maps database errors', async () => {
        expect((await exportTableData('T', 'csv')).error?.errorCode).toBe('NO_DATA');

        fakeDb.respond = () => sqlError(208, "Invalid object name 'dbo.T'.");
        expect((await exportTableData('T', 'csv')).error?.errorCode).toBe(208);
    });
});
