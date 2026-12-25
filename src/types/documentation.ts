/* Schema documentation, diagrams, API documentation and migration scripts. */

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
