import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * T-SQL reserved keywords (Microsoft "Reserved Keywords (Transact-SQL)"). Used unquoted as
 * a column alias they are a syntax error on every SQL Server, which a fake pool cannot
 * catch, so the SQL text in the source is checked directly.
 */
const RESERVED = new Set(
    `ADD ALL ALTER AND ANY AS ASC AUTHORIZATION BACKUP BEGIN BETWEEN BREAK BROWSE BULK BY CASCADE CASE CHECK
    CHECKPOINT CLOSE CLUSTERED COALESCE COLLATE COLUMN COMMIT COMPUTE CONSTRAINT CONTAINS CONTAINSTABLE CONTINUE
    CONVERT CREATE CROSS CURRENT CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP CURRENT_USER CURSOR DATABASE DBCC
    DEALLOCATE DECLARE DEFAULT DELETE DENY DESC DISK DISTINCT DISTRIBUTED DOUBLE DROP DUMP ELSE END ERRLVL ESCAPE
    EXCEPT EXEC EXECUTE EXISTS EXIT EXTERNAL FETCH FILE FILLFACTOR FOR FOREIGN FREETEXT FREETEXTTABLE FROM FULL
    FUNCTION GOTO GRANT GROUP HAVING HOLDLOCK IDENTITY IDENTITY_INSERT IDENTITYCOL IF IN INDEX INNER INSERT
    INTERSECT INTO IS JOIN KEY KILL LEFT LIKE LINENO LOAD MERGE NATIONAL NOCHECK NONCLUSTERED NOT NULL NULLIF OF
    OFF OFFSETS ON OPEN OPENDATASOURCE OPENQUERY OPENROWSET OPENXML OPTION OR ORDER OUTER OVER PERCENT PIVOT PLAN
    PRECISION PRIMARY PRINT PROC PROCEDURE PUBLIC RAISERROR READ READTEXT RECONFIGURE REFERENCES REPLICATION
    RESTORE RESTRICT RETURN REVERT REVOKE RIGHT ROLLBACK ROWCOUNT ROWGUIDCOL RULE SAVE SCHEMA SECURITYAUDIT SELECT
    SEMANTICKEYPHRASETABLE SEMANTICSIMILARITYDETAILSTABLE SEMANTICSIMILARITYTABLE SESSION_USER SET SETUSER SHUTDOWN
    SOME STATISTICS SYSTEM_USER TABLE TABLESAMPLE TEXTSIZE THEN TO TOP TRAN TRANSACTION TRIGGER TRUNCATE
    TRY_CONVERT TSEQUAL UNION UNIQUE UNPIVOT UPDATE UPDATETEXT USE USER VALUES VARYING VIEW WAITFOR WHEN WHERE
    WHILE WITH WITHIN WRITETEXT`.split(/\s+/)
);

const TOOLS_DIR = join(__dirname, '..', 'src', 'tools');

/** SQL text of every template literal in the tools that looks like a query. */
function sqlLiterals(): { file: string; line: number; sql: string }[] {
    const found: { file: string; line: number; sql: string }[] = [];
    for (const file of readdirSync(TOOLS_DIR).filter((f) => f.endsWith('.ts'))) {
        const source = readFileSync(join(TOOLS_DIR, file), 'utf8');
        for (const match of source.matchAll(/`([^`]*\bSELECT\b[^`]*)`/g)) {
            found.push({ file, line: source.slice(0, match.index).split('\n').length, sql: match[1] });
        }
    }
    return found;
}

describe('SQL in tool sources', () => {
    const literals = sqlLiterals();

    it('finds the queries to check', () => {
        expect(literals.length).toBeGreaterThan(50);
    });

    it('never uses a reserved keyword as an unquoted alias', () => {
        const offenders = literals.flatMap(({ file, line, sql }) =>
            [...sql.matchAll(/\bAS\s+([A-Za-z_][A-Za-z0-9_]*)\b/gi)]
                .filter((m) => RESERVED.has(m[1].toUpperCase()))
                // "CAST(x AS VARCHAR)" and similar type casts are not aliases.
                .map((m) => `${file}:${line} AS ${m[1]}`)
        );
        expect(offenders).toEqual([]);
    });

    it('never brackets a parameter name: [@column] is a literal identifier, not a bound value', () => {
        const offenders = literals.flatMap(({ file, line, sql }) =>
            [...sql.matchAll(/\[@\w+\]/g)].map((m) => `${file}:${line} ${m[0]}`)
        );
        expect(offenders).toEqual([]);
    });

    it('never compares a bit flag with 0 or 1: mssql returns bit columns as booleans', () => {
        const offenders = readdirSync(TOOLS_DIR)
            .filter((f) => f.endsWith('.ts'))
            .flatMap((file) =>
                readFileSync(join(TOOLS_DIR, file), 'utf8')
                    .split('\n')
                    .map((text, i) => ({ text, line: i + 1 }))
                    .filter(({ text }) => /\.(is_\w+|is[A-Z]\w*|has[A-Z_]\w*)\s*[!=]==?\s*[01]\b/.test(text))
                    .map(({ line }) => `${file}:${line}`)
            );
        expect(offenders).toEqual([]);
    });

    it('quotes both parts of a name passed to OBJECT_ID: @schema + \'.\' + @name breaks on dots and brackets', () => {
        const offenders = literals.flatMap(({ file, line, sql }) =>
            [...sql.matchAll(/OBJECT_ID\(\s*@\w+\s*\+/g)].map((m) => `${file}:${line} ${m[0]}`)
        );
        expect(offenders).toEqual([]);
    });

    it('passes a schema id to SCHEMA_NAME, never an object id', () => {
        const offenders = literals.flatMap(({ file, line, sql }) =>
            [...sql.matchAll(/(?<!OBJECT_)SCHEMA_NAME\(\s*\w+\.(object_id|referencing_id|referenced_id|parent_object_id|parent_id)\s*\)/g)].map(
                (m) => `${file}:${line} ${m[0]}`
            )
        );
        expect(offenders).toEqual([]);
    });

    it('never wraps a raw value in brackets: [${name}] lets "]" end the identifier, use quoteIdentifier', () => {
        const offenders = readdirSync(TOOLS_DIR)
            .filter((f) => f.endsWith('.ts'))
            .flatMap((file) =>
                readFileSync(join(TOOLS_DIR, file), 'utf8')
                    .split('\n')
                    .map((text, i) => ({ text, line: i + 1 }))
                    // mapSqlError only builds the error message; that text is never executed.
                    .filter(({ text }) => text.includes('[${') && !text.includes('mapSqlError'))
                    .map(({ line }) => `${file}:${line}`)
            );
        expect(offenders).toEqual([]);
    });
});
