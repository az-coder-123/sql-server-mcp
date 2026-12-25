import { Parser } from 'node-sql-parser';
import { getConfig } from '../config/database';
import { SqlValidationResult } from '../types';

/**
 * Keywords that start or enable a statement with side effects. T-SQL runs statements
 * separated only by whitespace, so "SELECT 1 BACKUP DATABASE ..." is two statements:
 * every such keyword is rejected anywhere outside literals, identifiers and comments.
 * `USE` is allowed only as the `USE HINT` / `USE PLAN` query hints.
 */
const BLOCKED_KEYWORDS = new RegExp(
    '\\b(' +
        [
            'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'TRUNCATE', 'INTO', 'UPDATETEXT', 'WRITETEXT', 'BULK',
            'DROP', 'ALTER', 'CREATE', 'GRANT', 'REVOKE', 'DENY', 'SETUSER', 'REVERT',
            'EXEC', 'EXECUTE', 'DECLARE', 'SET', 'GOTO', 'WAITFOR',
            'BEGIN', 'COMMIT', 'ROLLBACK', 'SAVE', 'RECEIVE', 'SEND',
            'BACKUP', 'RESTORE', 'DBCC', 'CHECKPOINT', 'SHUTDOWN', 'KILL', 'RECONFIGURE',
            'ENABLE', 'DISABLE',
            'OPENROWSET', 'OPENDATASOURCE', 'OPENQUERY', 'OPENXML',
            'XP_\\w*', 'SP_\\w*',
            'USE(?!\\s+(?:HINT|PLAN)\\b)',
        ].join('|') +
        ')\\b',
    'i'
);

/** Leading `USE [db];` that may precede a SELECT; its database name is an identifier. */
const USE_PREFIX = /^\s*USE\s+(?:\[(?:[^\]]|\]\])+\]|[\w.-]+)\s*;\s*/i;

const parser = new Parser();

interface MaskResult {
    masked?: string;
    error?: string;
}

/** End index (exclusive) of the nested block comment starting at i, or -1 if unterminated. */
function blockCommentEnd(sql: string, i: number): number {
    let depth = 1;
    let j = i + 2;
    while (j < sql.length && depth > 0) {
        if (sql[j] === '/' && sql[j + 1] === '*') {
            depth++;
            j += 2;
        } else if (sql[j] === '*' && sql[j + 1] === '/') {
            depth--;
            j += 2;
        } else {
            j++;
        }
    }
    return depth > 0 ? -1 : j;
}

/** Index of the closing delimiter of the quoted token starting at i (doubled = escaped), or -1. */
function quotedEnd(sql: string, i: number, close: string): number {
    let j = i + 1;
    while (j < sql.length) {
        if (sql[j] === close) {
            if (sql[j + 1] !== close) return j;
            j += 2; // escaped delimiter
        } else {
            j++;
        }
    }
    return -1;
}

const CLOSING: Record<string, string> = { "'": "'", '[': ']', '"': '"' };

/**
 * Replaces comments, string literals and quoted identifiers with spaces (same length),
 * so keyword and semicolon checks see only code. Follows T-SQL lexing: '' inside strings,
 * ]] inside brackets, "" inside quoted identifiers, nested block comments.
 */
export function maskSql(sql: string): MaskResult {
    let out = '';
    let i = 0;
    const blank = (text: string) => text.replace(/[^\n]/g, ' ');

    while (i < sql.length) {
        const ch = sql[i];
        const next = sql[i + 1];
        if (ch === '-' && next === '-') {
            const end = sql.indexOf('\n', i);
            const stop = end === -1 ? sql.length : end;
            out += blank(sql.slice(i, stop));
            i = stop;
        } else if (ch === '/' && next === '*') {
            const end = blockCommentEnd(sql, i);
            if (end === -1) return { error: 'Unterminated block comment.' };
            out += blank(sql.slice(i, end));
            i = end;
        } else if (CLOSING[ch]) {
            const end = quotedEnd(sql, i, CLOSING[ch]);
            if (end === -1) return { error: `Unterminated ${ch === "'" ? 'string literal' : 'quoted identifier'}.` };
            // Keep the delimiters so "N'x'" and "[a]" still read as one token.
            out += ch + blank(sql.slice(i + 1, end)) + CLOSING[ch];
            i = end + 1;
        } else {
            out += ch;
            i++;
        }
    }
    return { masked: out };
}

/**
 * Validates that a SQL query is a single read-only SELECT or CTE, optionally preceded
 * by `USE [db];`. Uses AST parsing with a regex fallback for T-SQL the parser rejects.
 */
export function validateQuery(sqlQuery: string): SqlValidationResult {
    const trimmed = sqlQuery.trim();

    if (!trimmed) {
        return { valid: false, error: 'Query cannot be empty.' };
    }

    const prefix = trimmed.match(USE_PREFIX)?.[0] ?? '';
    const body = trimmed.slice(prefix.length);

    const { masked, error } = maskSql(body);
    if (error || masked === undefined) {
        return { valid: false, error };
    }

    if (masked.includes(';')) {
        return { valid: false, error: 'Multi-statement queries are not allowed. Remove semicolons (;) from your query.' };
    }

    const blocked = masked.match(BLOCKED_KEYWORDS);
    if (blocked) {
        return {
            valid: false,
            error:
                `Keyword "${blocked[1].toUpperCase()}" is not allowed: only a single SELECT query is permitted. ` +
                'If it is a column or table name, wrap it in [brackets].',
        };
    }

    if (!/^\s*(SELECT|WITH)\b/i.test(masked)) {
        return { valid: false, error: 'Query must start with SELECT or WITH (CTE).' };
    }

    try {
        const ast = parser.astify(body, { database: 'TransactSQL' });
        const statements = Array.isArray(ast) ? ast : [ast];

        if (statements.length > 1) {
            return { valid: false, error: 'Multi-statement queries are not allowed.' };
        }
        if (statements[0].type !== 'select') {
            return { valid: false, error: `Only SELECT queries are allowed. Found: ${statements[0].type?.toUpperCase()}.` };
        }
    } catch {
        // The parser rejects some valid T-SQL (CROSS APPLY, advanced CTEs). The lexical checks
        // above already guarantee one statement made only of read-only keywords.
    }

    return { valid: true, sanitizedQuery: prefix + injectRowLimit(body, masked) };
}

/**
 * Injects TOP N into a SELECT query if no TOP or OFFSET…FETCH is present.
 * Detection runs on the masked text so literals and comments cannot hide or fake a TOP.
 */
function injectRowLimit(query: string, masked: string): string {
    const limit = getConfig().queryRowLimit;

    if (/\bTOP\s*\(?\s*\d+/i.test(masked) || /\bOFFSET\b[\s\S]*\bFETCH\s+(NEXT|FIRST)\b/i.test(masked)) {
        return query;
    }

    // For CTE queries (WITH ... AS (...) SELECT ...), inject TOP into the final SELECT.
    const cteMatch = masked.match(/^(\s*WITH\b[\s\S]+\)\s*)SELECT\b/i);
    if (cteMatch) {
        const at = cteMatch[1].length;
        return `${query.slice(0, at)}SELECT TOP ${limit} ${query.slice(at + 'SELECT'.length).replace(/^\s*/, '')}`;
    }

    // Standard SELECT: inject TOP after the SELECT keyword (and DISTINCT, which must come first).
    const selectMatch = masked.match(/^\s*SELECT(\s+DISTINCT)?\b/i);
    if (!selectMatch) {
        return query;
    }
    const at = selectMatch[0].length;
    return `${query.slice(0, at)} TOP ${limit}${query.slice(at)}`;
}
