import { APIEndpoint, APIParameter, APIResponse } from '../types';

/** Column facts needed to describe request bodies. */
export interface ApiColumn {
    name: string;
    dataType: string;
    isNullable: boolean;
    hasDefault: boolean;
    /** Identity, computed or rowversion: the client never sends it. */
    isGenerated: boolean;
}

/** Procedure parameter facts needed to describe its endpoint. */
export interface ApiProcedureParameter {
    paramName: string;
    dataType: string;
    isOutput: boolean;
    hasDefault: boolean;
}

const JSON_SCHEMA_TYPES: Record<string, string> = {
    TINYINT: 'integer',
    SMALLINT: 'integer',
    INT: 'integer',
    BIGINT: 'integer',
    BIT: 'boolean',
    DECIMAL: 'number',
    NUMERIC: 'number',
    FLOAT: 'number',
    REAL: 'number',
    MONEY: 'number',
    SMALLMONEY: 'number',
};

/** JSON Schema type for a SQL type such as "DECIMAL(10,2)"; strings, dates, GUIDs and binary map to string. */
export function jsonSchemaType(sqlType: string): string {
    const base = sqlType.toUpperCase().replace(/\(.*$/, '').trim();
    return JSON_SCHEMA_TYPES[base] ?? 'string';
}

const ERROR_SCHEMA = { type: 'object', properties: { error: { type: 'string' }, message: { type: 'string' } } };
const DATA_SCHEMA = { type: 'object', properties: { data: { type: 'object' } } };

function response(statusCode: number, description: string, schema: Record<string, unknown>): APIResponse {
    return { statusCode, description, contentType: 'application/json', schema };
}

function queryParam(name: string, description: string, type: string, example: unknown): APIParameter {
    return { name, in: 'query', description, required: false, type, example };
}

function fieldTypes(columns: ApiColumn[]): Record<string, unknown> {
    return Object.fromEntries(columns.map((col) => [col.name, { type: jsonSchemaType(col.dataType) }]));
}

/** "Order_Items" -> "<baseUrl>/order-items". */
export function resourcePath(baseUrl: string, name: string): string {
    return `${baseUrl}/${name.toLowerCase().replace(/_/g, '-')}`;
}

/** List, get, create, update and delete endpoints for one table. */
export function tableEndpoints(tableName: string, baseUrl: string, pkColumn: string, columns: ApiColumn[]): APIEndpoint[] {
    const tablePath = resourcePath(baseUrl, tableName);
    const itemPath = `${tablePath}/{${pkColumn}}`;
    const pkParam: APIParameter = { name: pkColumn, in: 'path', description: `${tableName} primary key`, required: true, type: 'string' };
    // Writable columns: the server generates identity, computed and rowversion values.
    const writable = columns.filter((col) => !col.isGenerated);
    const required = writable.filter((col) => !col.isNullable && !col.hasDefault).map((col) => col.name);
    const notFound = response(404, 'Resource not found', ERROR_SCHEMA);
    const tags = [tableName];

    const listSchema = {
        type: 'object',
        properties: {
            data: { type: 'array', items: { type: 'object' } },
            meta: {
                type: 'object',
                properties: { page: { type: 'integer' }, limit: { type: 'integer' }, total: { type: 'integer' }, totalPages: { type: 'integer' } },
            },
        },
    };
    const createErrorSchema = {
        type: 'object',
        properties: { error: { type: 'string' }, message: { type: 'string' }, details: { type: 'array', items: { type: 'object' } } },
    };

    return [
        {
            method: 'GET',
            path: tablePath,
            summary: `List all ${tableName}`,
            description: `Retrieve a paginated list of all ${tableName} records with optional filtering and sorting.`,
            parameters: [
                queryParam('page', 'Page number (default: 1)', 'integer', 1),
                queryParam('limit', 'Records per page (default: 20, max: 100)', 'integer', 20),
                queryParam('sort', 'Sort field', 'string', pkColumn),
                queryParam('order', 'Sort order (asc or desc)', 'string', 'asc'),
            ],
            requestBody: null,
            responses: [response(200, 'Successful response', listSchema), response(400, 'Bad request - invalid parameters', ERROR_SCHEMA)],
            tags,
        },
        {
            method: 'GET',
            path: itemPath,
            summary: `Get ${tableName} by ${pkColumn}`,
            description: `Retrieve a single ${tableName} record by its primary key.`,
            parameters: [pkParam],
            requestBody: null,
            responses: [response(200, 'Successful response', DATA_SCHEMA), notFound],
            tags,
        },
        {
            method: 'POST',
            path: tablePath,
            summary: `Create ${tableName}`,
            description: `Create a new ${tableName} record.`,
            parameters: [],
            requestBody: {
                description: `${tableName} object to create`,
                contentType: 'application/json',
                schema: { type: 'object', properties: fieldTypes(writable), required },
            },
            responses: [response(201, 'Resource created successfully', DATA_SCHEMA), response(400, 'Bad request - invalid data', createErrorSchema)],
            tags,
        },
        {
            method: 'PUT',
            path: itemPath,
            summary: `Update ${tableName}`,
            description: `Update an existing ${tableName} record. All fields are optional and will be partially updated.`,
            parameters: [pkParam],
            requestBody: {
                description: `${tableName} fields to update`,
                contentType: 'application/json',
                schema: { type: 'object', properties: fieldTypes(writable) },
            },
            responses: [response(200, 'Resource updated successfully', DATA_SCHEMA), notFound],
            tags,
        },
        {
            method: 'DELETE',
            path: itemPath,
            summary: `Delete ${tableName}`,
            description: `Delete a ${tableName} record by its primary key.`,
            parameters: [pkParam],
            requestBody: null,
            responses: [response(204, 'Resource deleted successfully', {}), notFound],
            tags,
        },
    ];
}

/**
 * POST endpoint for a stored procedure. Output parameters are omitted; the first input is also
 * shown as a query parameter, and a body is described when there is more than one input.
 */
export function procedureEndpoint(procedureName: string, baseUrl: string, params: ApiProcedureParameter[]): APIEndpoint {
    const inputs = params.filter((p) => !p.isOutput && p.paramName.startsWith('@'));
    const parameters: APIParameter[] = inputs.map((p) => {
        const name = p.paramName.substring(1);
        return { name, in: 'query', description: `Procedure parameter: ${name}`, required: !p.hasDefault, type: jsonSchemaType(p.dataType) };
    });
    const bodyFields = Object.fromEntries(parameters.map((p) => [p.name, { type: p.type }]));

    return {
        method: 'POST',
        path: resourcePath(baseUrl, procedureName),
        summary: `Execute ${procedureName}`,
        description: `Execute the stored procedure ${procedureName}`,
        parameters: parameters.length > 0 ? [parameters[0]] : [],
        requestBody:
            parameters.length > 1
                ? {
                      description: 'Procedure parameters',
                      contentType: 'application/json',
                      schema: { type: 'object', properties: bodyFields, required: parameters.filter((p) => p.required).map((p) => p.name) },
                  }
                : null,
        responses: [response(200, 'Procedure executed successfully', DATA_SCHEMA), response(400, 'Bad request - invalid parameters', ERROR_SCHEMA)],
        tags: ['Procedures'],
    };
}
