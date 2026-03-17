import { describe, expect, it, vi } from 'vitest';
import { validateQuery } from '../src/utils/sqlValidator';

// Mock getConfig to return consistent values for tests
vi.mock('../src/config/database', () => ({
    getConfig: () => ({
        queryRowLimit: 100,
        queryTimeoutMs: 30000,
        payloadMaxBytes: 1048576,
        cacheTtlSeconds: 3600,
    }),
}));

describe('sqlValidator', () => {
    describe('valid queries', () => {
        it('accepts a simple SELECT', () => {
            const result = validateQuery('SELECT * FROM Users');
            expect(result.valid).toBe(true);
            expect(result.sanitizedQuery).toContain('TOP 100');
        });

        it('accepts SELECT with WHERE clause', () => {
            const result = validateQuery("SELECT Name FROM Users WHERE Age > 18");
            expect(result.valid).toBe(true);
        });

        it('accepts a CTE (WITH ... SELECT)', () => {
            const result = validateQuery(`
        WITH ActiveUsers AS (
          SELECT * FROM Users WHERE Active = 1
        )
        SELECT * FROM ActiveUsers
        `);
            expect(result.valid).toBe(true);
        });

        it('preserves existing TOP clause', () => {
            const result = validateQuery('SELECT TOP 50 * FROM Users');
            expect(result.valid).toBe(true);
            expect(result.sanitizedQuery).toContain('TOP 50');
            expect(result.sanitizedQuery).not.toContain('TOP 100');
        });

        it('preserves existing OFFSET...FETCH', () => {
            const query = 'SELECT * FROM Users ORDER BY Id OFFSET 10 ROWS FETCH NEXT 20 ROWS ONLY';
            const result = validateQuery(query);
            expect(result.valid).toBe(true);
            expect(result.sanitizedQuery).not.toContain('TOP 100');
        });
    });

    describe('blocked queries', () => {
        it('rejects empty query', () => {
            const result = validateQuery('');
            expect(result.valid).toBe(false);
            expect(result.error).toContain('empty');
        });

        it('rejects INSERT', () => {
            const result = validateQuery("INSERT INTO Users (Name) VALUES ('test')");
            expect(result.valid).toBe(false);
            expect(result.error).toContain('INSERT');
        });

        it('rejects UPDATE', () => {
            const result = validateQuery("UPDATE Users SET Name = 'test'");
            expect(result.valid).toBe(false);
            expect(result.error).toContain('UPDATE');
        });

        it('rejects DELETE', () => {
            const result = validateQuery('DELETE FROM Users');
            expect(result.valid).toBe(false);
            expect(result.error).toContain('DELETE');
        });

        it('rejects DROP TABLE', () => {
            const result = validateQuery('DROP TABLE Users');
            expect(result.valid).toBe(false);
            expect(result.error).toContain('DROP');
        });

        it('rejects TRUNCATE', () => {
            const result = validateQuery('TRUNCATE TABLE Users');
            expect(result.valid).toBe(false);
            expect(result.error).toContain('TRUNCATE');
        });

        it('rejects EXEC', () => {
            const result = validateQuery('EXEC sp_help');
            expect(result.valid).toBe(false);
            expect(result.error).toContain('EXEC');
        });

        it('rejects multi-statement injection via semicolon', () => {
            const result = validateQuery("SELECT 1; DROP TABLE Users--");
            expect(result.valid).toBe(false);
        });

        it('rejects ALTER TABLE', () => {
            const result = validateQuery('ALTER TABLE Users ADD Column1 INT');
            expect(result.valid).toBe(false);
            expect(result.error).toContain('ALTER');
        });

        it('rejects CREATE TABLE', () => {
            const result = validateQuery('CREATE TABLE Hack (Id INT)');
            expect(result.valid).toBe(false);
            expect(result.error).toContain('CREATE');
        });

        it('rejects GRANT', () => {
            const result = validateQuery('GRANT SELECT ON Users TO hacker');
            expect(result.valid).toBe(false);
            expect(result.error).toContain('GRANT');
        });
    });

    describe('edge cases', () => {
        it('allows string literals containing blocked keywords', () => {
            const result = validateQuery("SELECT * FROM Logs WHERE Message LIKE '%DELETE%'");
            expect(result.valid).toBe(true);
        });

        it('rejects semicolons outside string literals', () => {
            const result = validateQuery("SELECT 1; SELECT 2");
            expect(result.valid).toBe(false);
        });
    });
});
