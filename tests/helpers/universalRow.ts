/**
 * Builds plausible SQL Server result rows for any column a tool reads, so handlers can
 * be driven through their "data present" branches without a real server.
 * Values are chosen from the column name: counts and sizes are numbers, is/has flags
 * are booleans, dates are Date objects, type names are real SQL Server type names.
 */

const NUMERIC = /(ms|seconds|count|size|mb|kb|rows|percent|percentage|pct|length|precision|scale|ordinal|reads|writes|impact|score|lookups|scans|seeks|updates|^avg|^min|^max|median|stddev|uptime|days|level|tasks|cpu|elapsed|_id$|id$|^value$|outliervalue|^count$|backupsize|page_count|^(total|nullable|string|largetext)columns$|nonclusteredindexes)/i;
const DATE = /(date|time$|_time|start$|finish|modified|created|cached)/i;
const FLAG = /^(is|has)|_pk$|^exists$|nullable|disabled|descending|unique|included|output|replication|^infindex$|^inindex$|^referenced$/i;

function valueFor(column: string, index: number): unknown {
    const lower = column.toLowerCase();
    if (/^(total|nullable|string|largetext)columns$/i.test(column)) return index + 2;
    if (FLAG.test(column)) return index === 0;
    if (DATE.test(column) && !/ms$|seconds$/i.test(column)) return new Date(Date.UTC(2026, 0, 1 + index));
    if (NUMERIC.test(column)) return index + 2;
    if (/datatype|data_type|^type$|usertype|user_type/.test(lower)) return index === 0 ? 'int' : 'nvarchar';
    if (/definition|querytext|^text$|sql/.test(lower)) return 'SELECT 1 AS one';
    if (/^state$|state_desc/.test(lower)) return 'ONLINE';
    if (/constrainttype|constraint_type/.test(lower)) return index === 0 ? 'PRIMARY KEY' : 'FOREIGN KEY';
    if (/collation/.test(lower)) return 'SQL_Latin1_General_CP1_CI_AS';
    if (/path|physicaldevice/.test(lower)) return `/var/backups/file${index}.bak`;
    if (/schema/.test(lower)) return 'dbo';
    return `${column}_${index}`;
}

/** Proxy row: any column read returns a value derived from its name; spreads as {}. */
export function universalRow(index = 0): Record<string, unknown> {
    const cache: Record<string, unknown> = {};
    return new Proxy(cache, {
        get(target, prop) {
            if (typeof prop !== 'string' || prop === 'then' || prop === 'toJSON') {
                return Reflect.get(target, prop);
            }
            if (!(prop in target)) {
                target[prop] = valueFor(prop, index);
            }
            return target[prop];
        },
        has: () => true,
    });
}

export function universalRows(count = 2): Record<string, unknown>[] {
    return Array.from({ length: count }, (_, i) => universalRow(i));
}
