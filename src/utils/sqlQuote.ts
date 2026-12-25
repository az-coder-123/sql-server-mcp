/**
 * Helpers for the few statements that cannot use bound parameters (identifiers,
 * BACKUP/RESTORE/CREATE DATABASE options, dynamic WHERE fragments).
 * T-SQL has no backslash escapes: doubling the closing delimiter is sufficient.
 * Prefer request.input() wherever the value is an ordinary literal in a query.
 */

/** Quotes a SQL Server identifier: my]db -> [my]]db]. */
export function quoteIdentifier(name: string): string {
    if (name.length === 0 || name.length > 128) {
        throw new RangeError(`Invalid SQL Server identifier length: ${name.length}`);
    }
    return `[${name.replace(/\]/g, ']]')}]`;
}

/** Quotes a Unicode string literal: O'Neil -> N'O''Neil'. */
export function quoteNString(value: string): string {
    return `N'${value.replace(/'/g, "''")}'`;
}

/**
 * Returns a safe integer for inlining (TOP, DATEADD, sizes). Non-finite or
 * out-of-range input falls back to the default or is clamped.
 */
export function toSqlInt(value: number | undefined, fallback: number, min: number, max: number): number {
    if (value === undefined || !Number.isFinite(value)) {
        return fallback;
    }
    return Math.min(max, Math.max(min, Math.trunc(value)));
}

/** Collation names are plain identifiers such as SQL_Latin1_General_CP1_CI_AS. */
export function isValidCollationName(name: string): boolean {
    return /^[A-Za-z0-9_]{1,128}$/.test(name);
}

/**
 * SQL that resolves @schema plus the named parameter to an object id, quoting both parts
 * so names containing dots, spaces or brackets resolve correctly.
 */
export function objectIdSql(nameParam: string): string {
    return `OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@${nameParam}))`;
}
