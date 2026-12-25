import { getConfig, getPool } from '../config/database';
import { QueryResult, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { serializeRow } from '../utils/serialize';
import { validateQuery } from '../utils/sqlValidator';

export async function executeReadQuery(sqlQuery: string): Promise<ToolResult> {
    // Validate the query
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
        const config = getConfig();
        const queryToRun = validation.sanitizedQuery!;

        const result = await pool.request().query(queryToRun);

        const columns = result.recordset.columns
            ? Object.keys(result.recordset.columns)
            : result.recordset.length > 0
                ? Object.keys(result.recordset[0])
                : [];

        const rows = result.recordset.map(serializeRow);

        // Check payload size and truncate if needed
        let truncated = false;
        let finalRows = rows;
        const payload = JSON.stringify(rows);

        if (Buffer.byteLength(payload, 'utf-8') > config.payloadMaxBytes) {
            // Binary search for the max number of rows that fit
            let lo = 0;
            let hi = rows.length;
            while (lo < hi) {
                const mid = Math.floor((lo + hi + 1) / 2);
                if (Buffer.byteLength(JSON.stringify(rows.slice(0, mid)), 'utf-8') <= config.payloadMaxBytes) {
                    lo = mid;
                } else {
                    hi = mid - 1;
                }
            }
            finalRows = rows.slice(0, lo);
            truncated = true;
        }

        const data: QueryResult = {
            columns,
            rows: finalRows,
            rowCount: finalRows.length,
            truncated,
        };

        if (truncated) {
            (data as QueryResult & { warning: string }).warning =
                'Result truncated due to size limits. Please refine your query with more specific WHERE clauses or fewer columns.';
        }

        return { success: true, data };
    } catch (err) {
        return mapSqlError(err, sqlQuery);
    }
}
