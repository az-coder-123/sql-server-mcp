import type { ValueCount } from './catalog';

/* Column distribution, dependencies, data integrity and data profiling. */

// Column Distribution
export interface ColumnDistribution {
    schema: string;
    tableName: string;
    columnName: string;
    dataType: string;
    totalRows: number;
    nullCount: number;
    nullPercentage: number;
    distinctCount: number;
    topValues: ValueCount[];
    numericStats: NumericStats | null;
    stringStats: StringStats | null;
}

export interface NumericStats {
    min: number;
    max: number;
    avg: number;
    median: number;
    stdDev: number;
}

export interface StringStats {
    avgLength: number;
    maxLength: number;
    minLength: number;
    patternMatches: PatternMatch[];
}

export interface PatternMatch {
    pattern: string;
    count: number;
    percentage: number;
}

// Schema Info
export interface SchemaInfo {
    name: string;
    owner: string;
    tableCount: number;
    viewCount: number;
    hasUserObjects: boolean;
}

// Table Dependencies
export interface TableDependency {
    schema: string;
    tableName: string;
    dependsOn: DependencyReference[];
    dependedBy: DependencyReference[];
    referencedByViews: string[];
    referencedByProcedures: string[];
}

export interface DependencyReference {
    schema: string;
    name: string;
    type: string;
}

// Column Usage
export interface ColumnUsage {
    schema: string;
    tableName: string;
    columnName: string;
    referencedInViews: string[];
    referencedInProcedures: string[];
    foreignKeyRelationships: string[];
    inIndexes: boolean;
}

// Data Integrity Validation
export interface DataIntegrityReport {
    schema: string;
    tableName: string;
    integrityScore: number;
    foreignKeyViolations: ForeignKeyViolation[];
    duplicateRecords: DuplicateIssue[];
    nullViolations: NullViolation[];
    recommendations: string[];
}

export interface ForeignKeyViolation {
    constraintName: string;
    column: string;
    referencedTable: string;
    referencedColumn: string;
    orphanCount: number;
    sampleValues: string[];
}

export interface DuplicateIssue {
    columns: string[];
    duplicateCount: number;
    sampleRows: Record<string, unknown>[];
}

export interface NullViolation {
    columnName: string;
    constraintType: string;
    actualNullCount: number;
}

// Comprehensive Data Profile
export interface ComprehensiveDataProfile {
    schema: string;
    tableName: string;
    overview: TableOverview;
    columnProfiles: DetailedColumnProfile[];
    dataQualityMetrics: DataQualityMetrics;
}

export interface TableOverview {
    rowCount: number;
    dataSizeMB: number;
    columnCount: number;
    createdAt: Date | null;
    lastModified: Date | null;
}

export interface DetailedColumnProfile extends ColumnDistribution {
    outliers: string[];
    patternAnalysis: PatternAnalysis;
}

export interface PatternAnalysis {
    commonPatterns: string[];
    patternCounts: Record<string, number>;
}

export interface DataQualityMetrics {
    overallScore: number;
    completenessScore: number;
    consistencyScore: number;
    validityScore: number;
    issues: string[];
}
