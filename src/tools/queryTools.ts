import { getConfig, getPool } from '../config/database';
import { QueryResult, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { serializeRow } from '../utils/serialize';
import { validateQuery } from '../utils/sqlValidator';

/** Column names from the driver metadata, or from the first row when there is none. */
export function columnNames(recordset: { columns?: object; [index: number]: object | undefined; length: number }): string[] {
    if (recordset.columns && Object.keys(recordset.columns).length > 0) return Object.keys(recordset.columns);
    return recordset.length > 0 && recordset[0] ? Object.keys(recordset[0]) : [];
}

/** The longest prefix of rows whose JSON fits in maxBytes (binary search). */
export function fitRows<T>(rows: T[], maxBytes: number): T[] {
    const size = (n: number) => Buffer.byteLength(JSON.stringify(rows.slice(0, n)), 'utf-8');
    if (size(rows.length) <= maxBytes) return rows;
    let lo = 0;
    let hi = rows.length;
    while (lo < hi) {
        const mid = Math.floor((lo + hi + 1) / 2);
        if (size(mid) <= maxBytes) lo = mid;
        else hi = mid - 1;
    }
    return rows.slice(0, lo);
}

export async function executeReadQuery(sqlQuery: string): Promise<ToolResult> {
    const validation = validateQuery(sqlQuery);
    if (!validation.valid) {
        return {
            success: false,
            error: {
                errorCode: 'VALIDATION_ERROR',
                message: validation.error!,
                suggestion: 'Rewrite your query as a read-only SELECT statement.',
                originalQuery: sqlQuery,
            },
        };
    }

    try {
        const pool = await getPool();
        const result = await pool.request().query(validation.sanitizedQuery!);
        const rows = result.recordset.map(serializeRow);
        const finalRows = fitRows(rows, getConfig().payloadMaxBytes);
        const truncated = finalRows.length < rows.length;

        const data: QueryResult & { warning?: string } = {
            columns: columnNames(result.recordset),
            rows: finalRows,
            rowCount: finalRows.length,
            truncated,
        };
        if (truncated) {
            data.warning = 'Result truncated due to size limits. Please refine your query with more specific WHERE clauses or fewer columns.';
        }
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err, sqlQuery);
    }
}
