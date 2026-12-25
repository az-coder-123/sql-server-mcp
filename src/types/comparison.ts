/* Schema comparison results. */

// Schema Comparison
export interface SchemaComparison {
    sourceSchema: string;
    targetSchema: string;
    comparisonDate: Date;
    summary: ComparisonSummary;
    tableChanges: TableChange[];
    viewChanges: ViewChange[];
    procedureChanges: ProcedureChange[];
}

export interface ComparisonSummary {
    tablesAdded: number;
    tablesModified: number;
    tablesRemoved: number;
    viewsAdded: number;
    viewsModified: number;
    viewsRemoved: number;
    proceduresAdded: number;
    proceduresModified: number;
    proceduresRemoved: number;
}

export interface TableChange {
    tableName: string;
    changeType: 'added' | 'modified' | 'removed';
    columnChanges: ColumnChange[];
    indexChanges: IndexChange[];
    constraintChanges: ConstraintChange[];
}

export interface ColumnChange {
    columnName: string;
    changeType: 'added' | 'modified' | 'removed';
    oldDefinition?: ColumnDefinition;
    newDefinition?: ColumnDefinition;
}

export interface ColumnDefinition {
    dataType: string;
    isNullable: boolean;
    defaultValue: string | null;
    maxLength: number | null;
}

export interface IndexChange {
    indexName: string;
    changeType: 'added' | 'removed';
    definition?: string;
}

export interface ConstraintChange {
    constraintName: string;
    changeType: 'added' | 'removed' | 'modified';
    definition?: string;
}

export interface ViewChange {
    viewName: string;
    changeType: 'added' | 'modified' | 'removed';
    oldDefinition?: string;
    newDefinition?: string;
}

export interface ProcedureChange {
    procedureName: string;
    changeType: 'added' | 'modified' | 'removed';
    oldDefinition?: string;
    newDefinition?: string;
}
