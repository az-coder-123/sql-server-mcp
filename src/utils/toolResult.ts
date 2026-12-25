import { ToolError } from '../types';

/** A tool failure that is not a SQL error (not found, invalid input): code, message and a fix. */
export function toolError(errorCode: string, message: string, suggestion: string): ToolError {
    return { success: false, error: { errorCode, message, suggestion } };
}
