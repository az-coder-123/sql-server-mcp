import { getConfig, getPool } from '../config/database';
import { ExportResult, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { validateQuery } from '../utils/sqlValidator';

/**
 * Serializes special SQL Server data types to JSON-safe values
 */
function serializeValue(value: unknown): unknown {
    if (value === null || value === undefined) return value;
    if (Buffer.isBuffer(value)) return '0x' + value.toString('hex');
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'object' && 'toString' in value) {
        const typeName = value.constructor?.name;
        if (typeName && typeName !== 'Object' && typeName !== 'Array') {
            return String(value);
        }
    }
    return value;
}

function serializeRow(row: Record<string, unknown>): Record<string, unknown> {
    const serialized: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(row)) {
        serialized[key] = serializeValue(val);
    }
    return serialized;
}

/**
 * Convert row data to CSV format
 */
function rowToCSV(row: Record<string, unknown>, columns: string[]): string {
    return columns
        .map((col) => {
            const val = row[col];
            if (val === null || val === undefined) return '';
            const strVal = String(val);
            // Escape quotes and wrap in quotes if contains comma, quote, or newline
            if (strVal.includes(',') || strVal.includes('"') || strVal.includes('\n')) {
                return '"' + strVal.replace(/"/g, '""') + '"';
            }
            return strVal;
        })
        .join(',');
}

/**
 * Escape SQL identifiers to prevent SQL injection
 */
function escapeIdentifier(name: string): string {
    return `[${name.replace(/\]/g, ']]')}]`;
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
        const maxRows = limit || 1000;
        const pool = await getPool();
        const config = getConfig();

        // Build the query
        const escapedTableName = escapeIdentifier(tableName);
        const escapedSchema = escapeIdentifier(schemaName);

        let sqlQuery = `SELECT * FROM ${escapedSchema}.${escapedTableName}`;

        if (whereClause) {
            // Validate WHERE clause to prevent injection
            const validation = validateQuery(`SELECT * FROM table WHERE ${whereClause}`);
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
            sqlQuery += ` WHERE ${whereClause}`;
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
            const header = columns.join(',');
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