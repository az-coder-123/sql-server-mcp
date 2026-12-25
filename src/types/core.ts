/* Tool results and core catalog shapes. */

export interface ColumnInfo {
    name: string;
    dataType: string;
    maxLength: number | null;
    isNullable: boolean;
    isPrimaryKey: boolean;
    defaultValue: string | null;
    description?: string;
}

export interface TableInfo {
    schema: string;
    name: string;
    type: 'BASE TABLE' | 'VIEW';
}

export interface DatabaseInfo {
    name: string;
}

export interface ForeignKeyRelationship {
    constraintName: string;
    parentSchema: string;
    parentTable: string;
    parentColumn: string;
    referencedSchema: string;
    referencedTable: string;
    referencedColumn: string;
}

export interface QueryResult {
    columns: string[];
    rows: Record<string, unknown>[];
    rowCount: number;
    truncated: boolean;
}

export interface ToolSuccess {
    success: true;
    data: unknown;
}

export interface ToolError {
    success: false;
    error: {
        errorCode: number | string;
        message: string;
        suggestion: string;
        originalQuery?: string;
    };
}

export type ToolResult = ToolSuccess | ToolError;

export interface SqlValidationResult {
    valid: boolean;
    error?: string;
    sanitizedQuery?: string;
}
