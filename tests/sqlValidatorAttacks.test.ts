import { describe, expect, it } from 'vitest';

import { maskSql, validateQuery } from '../src/utils/sqlValidator';

describe('validateQuery: statements with side effects are rejected', () => {
    // T-SQL runs statements separated only by whitespace, so each of these is a write
    // hidden behind a leading SELECT.
    it.each([
        ['SELECT INTO creates a table', 'SELECT * INTO dbo.Copy FROM dbo.Orders'],
        ['DBCC', 'SELECT 1 DBCC SHRINKDATABASE(Sales)'],
        ['BACKUP', "SELECT 1 BACKUP DATABASE Sales TO DISK = 'C:\\x.bak'"],
        ['RESTORE', "SELECT 1 RESTORE DATABASE Sales FROM DISK = 'C:\\x.bak'"],
        ['DENY', 'SELECT 1 DENY SELECT ON dbo.Orders TO public'],
        ['OPENQUERY pass-through', "SELECT * FROM OPENQUERY(LinkedSrv, 'DELETE FROM t')"],
        ['WAITFOR', "SELECT 1 WAITFOR DELAY '00:10:00'"],
        ['DISABLE TRIGGER', 'SELECT 1 DISABLE TRIGGER ALL ON DATABASE'],
        ['CHECKPOINT', 'SELECT 1 CHECKPOINT'],
        ['USE after SELECT', 'SELECT 1 USE master'],
        ['DECLARE', 'SELECT 1 DECLARE @x INT'],
        ['SET', 'SELECT 1 SET IDENTITY_INSERT dbo.Orders ON'],
        ['BEGIN TRAN', 'SELECT 1 BEGIN TRAN'],
        ['xp_ procedure', 'SELECT * FROM xp_cmdshell'],
        ['write after USE prefix', 'USE Sales; SELECT 1 DBCC CHECKDB'],
        ['quote inside a block comment hides DROP', "SELECT 1 /* ' */ DROP TABLE dbo.Orders -- '"],
        ['quote inside a line comment hides DELETE', "SELECT 1 -- '\nDELETE FROM dbo.Orders --'"],
        ['nested block comment ends early in naive parsers', 'SELECT 1 /* a /* b */ c */ DROP TABLE t'],
    ])('%s', (_label, query) => {
        expect(validateQuery(query).valid).toBe(false);
    });

    it('rejects a second statement after a semicolon, including after USE', () => {
        expect(validateQuery('SELECT 1; SELECT 2').valid).toBe(false);
        expect(validateQuery('USE Sales; SELECT 1; SELECT 2').valid).toBe(false);
    });

    it.each([
        ["SELECT 'abc"],
        ['SELECT 1 /* open'],
        ['SELECT [Orders FROM dbo.x'],
        ['SELECT "Orders FROM dbo.x'],
    ])('rejects unterminated literals and comments: %s', (query) => {
        expect(validateQuery(query).error).toMatch(/Unterminated/);
    });

    it('rejects queries that do not start with SELECT or WITH', () => {
        expect(validateQuery('VALUES (1)').valid).toBe(false);
        expect(validateQuery('USE Sales; VALUES (1)').valid).toBe(false);
    });
});

describe('validateQuery: legitimate read queries are accepted', () => {
    it.each([
        ['CROSS APPLY (parser fallback)', 'SELECT * FROM dbo.Orders o CROSS APPLY dbo.fn(o.Id) AS f'],
        ['keywords inside string literals', "SELECT * FROM dbo.Log WHERE Message = 'DROP TABLE; DELETE'"],
        ['escaped quotes', "SELECT * FROM dbo.Users WHERE Name = 'O''Neil'"],
        ['bracketed identifiers with keywords or semicolons', 'SELECT [Set], [a;b], [x]]y] FROM dbo.[Update]'],
        ['double-quoted identifiers', 'SELECT "Delete" FROM dbo.Orders'],
        ['keywords in comments', 'SELECT 1 -- DROP TABLE x\n/* DELETE */'],
        ['USE HINT query hint', "SELECT * FROM dbo.Orders OPTION (USE HINT('DISABLE_OPTIMIZER_ROWGOAL'))"],
        ['OFFSET is not SET', 'SELECT * FROM dbo.Orders ORDER BY Id OFFSET 10 ROWS FETCH NEXT 5 ROWS ONLY'],
        ['Unicode identifiers', 'SELECT [Größe des Kunden] FROM dbo.[Café clients]'],
    ])('%s', (_label, query) => {
        const result = validateQuery(query);
        expect(result.error).toBeUndefined();
        expect(result.valid).toBe(true);
    });
});

describe('validateQuery: row limit injection', () => {
    it('injects TOP after SELECT', () => {
        expect(validateQuery('SELECT * FROM dbo.Orders').sanitizedQuery).toBe('SELECT TOP 100 * FROM dbo.Orders');
    });

    it('injects TOP after DISTINCT (TOP before DISTINCT is a syntax error)', () => {
        expect(validateQuery('SELECT DISTINCT Status FROM dbo.Orders').sanitizedQuery).toBe(
            'SELECT DISTINCT TOP 100 Status FROM dbo.Orders'
        );
    });

    it('injects TOP into the final SELECT of a CTE', () => {
        expect(validateQuery('WITH c AS (SELECT Id FROM dbo.Orders) SELECT Id FROM c').sanitizedQuery).toBe(
            'WITH c AS (SELECT Id FROM dbo.Orders) SELECT TOP 100 Id FROM c'
        );
    });

    it('limits queries that start with USE (previously unlimited)', () => {
        expect(validateQuery('USE [Sales DB]; SELECT * FROM dbo.Orders').sanitizedQuery).toBe(
            'USE [Sales DB]; SELECT TOP 100 * FROM dbo.Orders'
        );
    });

    it('keeps an existing TOP, including TOP (n)', () => {
        expect(validateQuery('SELECT TOP 5 * FROM dbo.Orders').sanitizedQuery).toBe('SELECT TOP 5 * FROM dbo.Orders');
        expect(validateQuery('SELECT TOP (5) * FROM dbo.Orders').sanitizedQuery).toBe('SELECT TOP (5) * FROM dbo.Orders');
    });

    it('is not fooled by TOP or OFFSET text inside a literal or comment', () => {
        expect(validateQuery("SELECT 'TOP 5' AS t FROM dbo.Orders").sanitizedQuery).toBe(
            "SELECT TOP 100 'TOP 5' AS t FROM dbo.Orders"
        );
        expect(validateQuery('SELECT * FROM dbo.Orders /* OFFSET 1 ROWS FETCH NEXT 1 ROWS */').sanitizedQuery).toMatch(
            /^SELECT TOP 100 /
        );
    });
});

describe('maskSql', () => {
    it('blanks literals, identifiers and comments but keeps length and newlines', () => {
        const sql = "SELECT 'a;b', [c;d], \"e\" -- f;\n/* g; */ FROM t";
        const { masked } = maskSql(sql);
        expect(masked).toHaveLength(sql.length);
        expect(masked).not.toContain(';');
        expect(masked).toContain('\n');
        expect(masked).toMatch(/^SELECT '   ', \[   \], " " /);
    });
});
