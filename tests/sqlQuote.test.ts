import { describe, expect, it } from 'vitest';

import { isValidCollationName, quoteIdentifier, quoteNString, toSqlInt } from '../src/utils/sqlQuote';

describe('sqlQuote', () => {
    describe('quoteIdentifier', () => {
        it('brackets plain names', () => {
            expect(quoteIdentifier('Sales')).toBe('[Sales]');
            expect(quoteIdentifier('My DB')).toBe('[My DB]');
        });

        it('doubles closing brackets so a name cannot end the identifier', () => {
            expect(quoteIdentifier('x]; DROP DATABASE prod; --')).toBe('[x]]; DROP DATABASE prod; --]');
        });

        it('rejects empty and over-long names', () => {
            expect(() => quoteIdentifier('')).toThrow(RangeError);
            expect(() => quoteIdentifier('a'.repeat(129))).toThrow(RangeError);
        });
    });

    describe('quoteNString', () => {
        it('wraps values as Unicode literals', () => {
            expect(quoteNString('dbo')).toBe("N'dbo'");
            expect(quoteNString('Größe')).toBe("N'Größe'");
        });

        it('doubles single quotes so a value cannot end the literal', () => {
            expect(quoteNString("C:\\b.bak'; DROP DATABASE prod; --")).toBe("N'C:\\b.bak''; DROP DATABASE prod; --'");
        });
    });

    describe('toSqlInt', () => {
        it('uses the fallback for missing or non-finite values', () => {
            expect(toSqlInt(undefined, 10, 1, 100)).toBe(10);
            expect(toSqlInt(Number.NaN, 10, 1, 100)).toBe(10);
            expect(toSqlInt(Number.POSITIVE_INFINITY, 10, 1, 100)).toBe(10);
        });

        it('truncates and clamps', () => {
            expect(toSqlInt(5.9, 10, 1, 100)).toBe(5);
            expect(toSqlInt(-3, 10, 1, 100)).toBe(1);
            expect(toSqlInt(1e9, 10, 1, 100)).toBe(100);
        });
    });

    it('accepts only plain collation names', () => {
        expect(isValidCollationName('SQL_Latin1_General_CP1_CI_AS')).toBe(true);
        expect(isValidCollationName('Vietnamese_CI_AS')).toBe(true);
        expect(isValidCollationName('Latin1_General_CI_AS; DROP DATABASE x')).toBe(false);
    });
});
