import { describe, expect, it } from 'vitest';
import { mapSqlError } from '../src/utils/errorMapper';

describe('errorMapper', () => {
    it('maps Msg 207 (invalid column name)', () => {
        const err = { number: 207, message: "Invalid column name 'Foo'." };
        const result = mapSqlError(err, 'SELECT Foo FROM Bar');
        expect(result.success).toBe(false);
        expect(result.error.errorCode).toBe(207);
        expect(result.error.suggestion).toContain('describe_table');
        expect(result.error.originalQuery).toBe('SELECT Foo FROM Bar');
    });

    it('maps Msg 208 (object not found)', () => {
        const err = { number: 208, message: "Invalid object name 'NonExistent'." };
        const result = mapSqlError(err);
        expect(result.success).toBe(false);
        expect(result.error.errorCode).toBe(208);
        expect(result.error.suggestion).toContain('list_tables');
    });

    it('maps Msg 8134 (divide by zero)', () => {
        const err = { number: 8134, message: 'Divide by zero error encountered.' };
        const result = mapSqlError(err);
        expect(result.error.suggestion).toContain('NULLIF');
    });

    it('maps Msg 4060 (cannot open database)', () => {
        const err = { number: 4060, message: 'Cannot open database' };
        const result = mapSqlError(err);
        expect(result.error.suggestion).toContain('list_databases');
    });

    it('handles unknown error codes', () => {
        const err = { number: 99999, message: 'Unknown error' };
        const result = mapSqlError(err);
        expect(result.error.suggestion).toContain('unexpected');
    });

    it('handles non-SQL errors', () => {
        const err = new Error('Connection timed out');
        const result = mapSqlError(err);
        expect(result.error.errorCode).toBe(0);
        expect(result.error.message).toContain('Connection timed out');
    });
});
