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

// Table Statistics
export interface TableStatistics {
    schema: string;
    name: string;
    rowCount: number;
    dataSizeMB: number;
    indexSizeMB: number;
    totalSizeMB: number;
    createdAt: Date | null;
    lastModified: Date | null;
}

// Table Indexes
export interface TableIndex {
    name: string;
    type: string;
    isUnique: boolean;
    isPrimaryKey: boolean;
    columns: IndexColumn[];
    filterDefinition: string | null;
}

export interface IndexColumn {
    name: string;
    isDescending: boolean;
    isIncluded: boolean;
}

// Stored Procedures
export interface StoredProcedure {
    schema: string;
    name: string;
    type: string;
    createdAt: Date;
    lastModified: Date;
    parameters: ProcedureParameter[];
}

export interface ProcedureParameter {
    name: string;
    dataType: string;
    maxLength: number | null;
    isOutput: boolean;
    hasDefaultValue: boolean;
}

// Table Analysis
export interface TableAnalysis {
    schema: string;
    name: string;
    rowCount: number;
    columnAnalysis: ColumnAnalysis[];
}

export interface ColumnAnalysis {
    name: string;
    dataType: string;
    nullCount: number;
    nullPercentage: number;
    distinctCount: number;
    topValues: ValueCount[];
}

export interface ValueCount {
    value: string;
    count: number;
}

// Export Result
export interface ExportResult {
    schema: string;
    table: string;
    format: 'json' | 'csv';
    rowCount: number;
    data: string;
}

// View Definition
export interface ViewDefinition {
    schema: string;
    name: string;
    definition: string;
    referencedTables: ReferencedTable[];
}

export interface ReferencedTable {
    schema: string;
    name: string;
}

// Constraints
export interface TableConstraint {
    schema: string;
    tableName: string;
    constraintName: string;
    constraintType: string;
    columns: string[];
    definition: string | null;
}

// Server Information
export interface ServerInfo {
    version: string;
    edition: string;
    serverName: string;
    currentDatabase: string;
    uptime: number | null;
    collation: string;
}

// Stored Procedure Definition
export interface ProcedureDefinition {
    schema: string;
    name: string;
    type: string;
    definition: string;
    parameters: ProcedureParameter[];
}

// Database Users
export interface DatabaseUser {
    name: string;
    type: string;
    defaultSchema: string;
    authenticationType: string;
    loginName: string | null;
    roles: string[];
}

// User Permissions
export interface UserPermission {
    objectType: string;
    objectName: string;
    schema: string;
    permissionName: string;
    state: string;
    grantOption: boolean;
    columnName: string | null;
}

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

// Schema Documentation
export interface SchemaDocumentation {
    schemaName: string;
    description: string;
    tables: TableDocumentation[];
    views: ViewDocumentation[];
    createdAt: Date;
}

export interface TableDocumentation {
    schema: string;
    tableName: string;
    description: string;
    columns: ColumnDocumentation[];
    indexes: string[];
    constraints: string[];
    foreignKeys: ForeignKeyDoc[];
    rowEstimate: number;
    lastModified: Date;
}

export interface ColumnDocumentation {
    name: string;
    dataType: string;
    maxLength: number | null;
    isNullable: boolean;
    isPrimaryKey: boolean;
    isForeignKey: boolean;
    defaultValue: string | null;
    description?: string;
}

export interface ForeignKeyDoc {
    constraintName: string;
    column: string;
    referencedSchema: string;
    referencedTable: string;
    referencedColumn: string;
}

export interface ViewDocumentation {
    schema: string;
    viewName: string;
    description: string;
    definition: string;
    referencedTables: string[];
}

// Entity Relationship Diagram
export interface EntityRelationshipDiagram {
    schemaName: string;
    format: 'mermaid' | 'plantuml' | 'dot';
    diagramCode: string;
    tables: TableNode[];
    relationships: RelationshipEdge[];
}

export interface TableNode {
    id: string;
    name: string;
    columns: string[];
    /** SQL type name of each entry in `columns`, same order. */
    columnTypes?: string[];
    isView: boolean;
}

export interface RelationshipEdge {
    from: string;
    to: string;
    type: 'one-to-one' | 'one-to-many' | 'many-to-many';
    label: string;
}

// API Documentation
export interface APIDocumentation {
    title: string;
    description: string;
    version: string;
    baseUrl: string;
    endpoints: APIEndpoint[];
    generatedAt: Date;
}

export interface APIEndpoint {
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
    path: string;
    summary: string;
    description: string;
    parameters: APIParameter[];
    requestBody: APIRequestBody | null;
    responses: APIResponse[];
    tags: string[];
}

export interface APIParameter {
    name: string;
    in: 'query' | 'path' | 'header' | 'cookie';
    description: string;
    required: boolean;
    type: string;
    example?: unknown;
}

export interface APIRequestBody {
    description: string;
    contentType: string;
    schema: unknown;
}

export interface APIResponse {
    statusCode: number;
    description: string;
    contentType: string;
    schema: unknown;
}

// Migration Scripts
export interface MigrationScript {
    name: string;
    description: string;
    type: 'create' | 'alter' | 'drop' | 'data';
    upScript: string;
    downScript: string;
    estimatedTime: number;
    riskLevel: 'low' | 'medium' | 'high';
}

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
