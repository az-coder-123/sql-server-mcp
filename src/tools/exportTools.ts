import { getConfig, getPool } from '../config/database';
import { ExportResult, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { serializeRow } from '../utils/serialize';
import { quoteIdentifier, toSqlInt } from '../utils/sqlQuote';
import { validateQuery } from '../utils/sqlValidator';

/**
 * Convert row data to CSV format
 */
function csvField(value: unknown): string {
    if (value === null || value === undefined) return '';
    const text = String(value);
    // RFC 4180: quote fields containing a delimiter, quote, CR or LF; double inner quotes.
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function rowToCSV(row: Record<string, unknown>, columns: string[]): string {
    return columns.map((col) => csvField(row[col])).join(',');
}

/**
 * Export table data to JSON or CSV format
 * @param tableName Name of the table
 * @param format Export format ('json' or 'csv')
 * @param schema Schema name (default: dbo)
 * @param whereClause Optional WHERE clause to filter data
 * @param limit Maximum number of rows to export (default: 1000)
 */
export async function exportTableData(
    tableName: string,
    format: 'json' | 'csv',
    schema?: string,
    whereClause?: string,
    limit?: number
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const maxRows = toSqlInt(limit, 1000, 1, 100_000);
        const pool = await getPool();
        const config = getConfig();

        // Build the query
        const escapedTableName = quoteIdentifier(tableName);
        const escapedSchema = quoteIdentifier(schemaName);

        let sqlQuery = `SELECT * FROM ${escapedSchema}.${escapedTableName}`;

        if (whereClause) {
            // Validate WHERE clause to prevent injection
            // Validate exactly the text that will run. The clause is parenthesized and followed by a
            // newline so a trailing "--" comment cannot swallow the ORDER BY ... FETCH row limit.
            const filter = `WHERE (${whereClause})\n`;
            const validation = validateQuery(`SELECT * FROM t ${filter}`);
            if (!validation.valid) {
                return {
                    success: false,
                    error: {
                        errorCode: 'INVALID_WHERE_CLAUSE',
                        message: `Invalid WHERE clause: ${validation.error}`,
                        suggestion: 'Use a valid SQL WHERE clause condition.',
                    },
                };
            }
            sqlQuery += ` ${filter}`;
        }

        sqlQuery += ` ORDER BY (SELECT NULL) OFFSET 0 ROWS FETCH NEXT ${maxRows} ROWS ONLY`;

        const result = await pool.request().query(sqlQuery);

        if (result.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'NO_DATA',
                    message: `No data found in table "${schemaName}.${tableName}" with the specified criteria.`,
                    suggestion: 'Check the table name, schema, or WHERE clause.',
                },
            };
        }

        const columns =
            result.recordset.columns && Object.keys(result.recordset.columns).length > 0
                ? Object.keys(result.recordset.columns)
                : Object.keys(result.recordset[0]);

        const rows = result.recordset.map(serializeRow);

        let exportedData: string;

        if (format === 'json') {
            exportedData = JSON.stringify(rows, null, 2);
        } else {
            // CSV format
            const header = columns.map(csvField).join(',');
            const csvRows = rows.map((row) => rowToCSV(row, columns));
            exportedData = [header, ...csvRows].join('\n');
        }

        const data: ExportResult = {
            schema: schemaName,
            table: tableName,
            format: format,
            rowCount: rows.length,
            data: exportedData,
        };

        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}