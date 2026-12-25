import { getPool } from '../config/database';
import { ExportResult, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { serializeRow } from '../utils/serialize';
import { quoteIdentifier, toSqlInt } from '../utils/sqlQuote';
import { validateQuery } from '../utils/sqlValidator';
import { columnNames } from './queryTools';
import { toolError } from '../utils/toolResult';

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
 * WHERE text to append, or an error. The exact text that will run is validated: the clause is
 * parenthesized and followed by a newline so a trailing "--" comment cannot swallow the row limit.
 */
function whereFilter(whereClause?: string): { filter: string; error?: string } {
    if (!whereClause) return { filter: '' };
    const filter = ` WHERE (${whereClause})\n`;
    const validation = validateQuery(`SELECT * FROM t${filter}`);
    return validation.valid ? { filter } : { filter: '', error: validation.error };
}

function render(format: 'json' | 'csv', rows: Record<string, unknown>[], columns: string[]): string {
    if (format === 'json') return JSON.stringify(rows, null, 2);
    return [columns.map(csvField).join(','), ...rows.map((row) => rowToCSV(row, columns))].join('\n');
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
        const { filter, error } = whereFilter(whereClause);
        if (error) {
            return toolError('INVALID_WHERE_CLAUSE', `Invalid WHERE clause: ${error}`, 'Use a valid SQL WHERE clause condition.');
        }

        const pool = await getPool();
        const result = await pool
            .request()
            .query(
                `SELECT * FROM ${quoteIdentifier(schemaName)}.${quoteIdentifier(tableName)}${filter} ` +
                    `ORDER BY (SELECT NULL) OFFSET 0 ROWS FETCH NEXT ${maxRows} ROWS ONLY`
            );
        if (result.recordset.length === 0) {
            return toolError('NO_DATA', `No data found in table "${schemaName}.${tableName}" with the specified criteria.`, 'Check the table name, schema, or WHERE clause.');
        }

        const rows = result.recordset.map(serializeRow);
        const data: ExportResult = {
            schema: schemaName,
            table: tableName,
            format,
            rowCount: rows.length,
            data: render(format, rows, columnNames(result.recordset)),
        };
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}
