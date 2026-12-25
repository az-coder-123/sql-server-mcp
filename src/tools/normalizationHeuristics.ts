import { quoteNString } from '../utils/sqlQuote';

export interface TableShape {
    tableName: string;
    columnCount: number;
    nullableColumns: number;
    stringColumns: number;
    largeTextColumns: number;
}

/** The three catalog queries of analyze_normalization_level, values quoted inline. */
export function normalizationQueries(schema: string, tableName?: string) {
    const scope = `OBJECT_SCHEMA_NAME(t.object_id) = ${quoteNString(schema)}
        ${tableName ? `AND t.name = ${quoteNString(tableName)}` : ''}`;
    return {
        tables: `
    SELECT
        t.name AS tableName,
        COUNT(c.column_id) AS columnCount,
        SUM(CASE WHEN c.is_nullable = 1 THEN 1 ELSE 0 END) AS nullableColumns,
        SUM(CASE WHEN ty.name IN ('varchar', 'nvarchar', 'char', 'nchar') THEN 1 ELSE 0 END) AS stringColumns,
        SUM(CASE WHEN ty.name IN ('varchar', 'nvarchar') AND (c.max_length > 500 OR c.max_length = -1) THEN 1 ELSE 0 END) AS largeTextColumns
    FROM sys.tables t
    INNER JOIN sys.columns c ON t.object_id = c.object_id
    INNER JOIN sys.types ty ON c.user_type_id = ty.user_type_id
    WHERE ${scope}
    GROUP BY t.object_id, t.name`,
        // Possible 1NF violations: three or more columns named like a repeating group.
        repeatingGroups: `
    SELECT
        t.name AS tableName,
        STRING_AGG(c.name, ', ') AS potentialRepeatingColumns
    FROM sys.tables t
    INNER JOIN sys.columns c ON t.object_id = c.object_id
    WHERE ${scope}
        AND (
            c.name LIKE '%[0-9]'
            OR c.name LIKE '%[_]A' OR c.name LIKE '%[_]B' OR c.name LIKE '%[_]C'
            OR c.name LIKE 'col%' OR c.name LIKE 'field%'
        )
    GROUP BY t.object_id, t.name
    HAVING COUNT(*) >= 3`,
        // Tables with a composite primary key, where 2NF partial dependencies can occur.
        compositeKeys: `
    SELECT
        t.name AS tableName,
        STRING_AGG(c.name, ', ') WITHIN GROUP (ORDER BY ic.key_ordinal) AS keyColumns,
        (SELECT COUNT(*) FROM sys.columns tc WHERE tc.object_id = t.object_id) AS totalColumns
    FROM sys.tables t
    INNER JOIN sys.indexes i ON t.object_id = i.object_id AND i.is_primary_key = 1
    INNER JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
    INNER JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
    WHERE ${scope}
    GROUP BY t.object_id, t.name
    HAVING COUNT(*) >= 2`,
    };
}

/** Scores a table from 100 down by heuristic findings; not a proof of a normal form. */
export function scoreTable(table: TableShape, hasRepeatingGroup: boolean) {
    const issues: string[] = [];
    let score = 100;
    if (hasRepeatingGroup) {
        issues.push('⚠️ Potential 1NF violation: Possible repeating group columns detected');
        score -= 20;
    }
    const nullableRatio = table.columnCount > 0 ? table.nullableColumns / table.columnCount : 0;
    if (nullableRatio > 0.5) {
        issues.push(`⚠️ High nullable column ratio (${Math.round(nullableRatio * 100)}%): May indicate incomplete data model`);
        score -= 10;
    }
    if (table.largeTextColumns > 2) {
        issues.push(`⚠️ Multiple large text columns (${table.largeTextColumns}): Consider separate table for LOB data`);
        score -= 15;
    }
    if (table.columnCount > 30) {
        issues.push(`⚠️ Wide table (${table.columnCount} columns): Consider vertical partitioning`);
        score -= 10;
    }
    return {
        tableName: table.tableName,
        columnCount: table.columnCount,
        nullableColumns: table.nullableColumns,
        stringColumns: table.stringColumns,
        largeTextColumns: table.largeTextColumns,
        normalizationScore: Math.max(0, score),
        issues,
        status: score >= 80 ? 'Good' : score >= 60 ? 'Fair' : 'Needs Review',
    };
}
