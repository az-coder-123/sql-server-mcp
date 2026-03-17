import { ToolError } from '../types';

interface SqlServerError {
    number?: number;
    message?: string;
    state?: number;
    class?: number;
}

const ERROR_MAP: Record<number, string> = {
    207: 'Invalid column name. Use the "describe_table" tool to check available columns for this table.',
    208: 'Table or view not found. Use the "list_tables" tool to see available tables in the current database.',
    245: 'Data type conversion failed. Check column data types using "describe_table" and add appropriate CAST/CONVERT.',
    515: 'Cannot insert NULL into a NOT NULL column.',
    547: 'Foreign key constraint violation. Use "get_table_relationships" to understand table relationships.',
    2627: 'Unique constraint violation — duplicate key.',
    2714: 'Object already exists in the database.',
    4060: 'Cannot open the requested database. Use "list_databases" to check available databases.',
    8134: 'Divide by zero encountered. Add a NULLIF() or CASE guard to prevent division by zero.',
    18456: 'Login failed. Check your DB_USER and DB_PASSWORD environment variables.',
};

export function mapSqlError(err: unknown, originalQuery?: string): ToolError {
    const sqlErr = err as SqlServerError;
    const code = sqlErr.number ?? 0;
    const message = sqlErr.message ?? String(err);

    const suggestion = ERROR_MAP[code]
        || 'An unexpected database error occurred. Review the error message and adjust your query.';

    return {
        success: false,
        error: {
            errorCode: code,
            message,
            suggestion,
            originalQuery,
        },
    };
}
