import { getPool } from '../config/database';
import {
    APIDocumentation,
    APIEndpoint,
    APIParameter,
    ToolResult
} from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * Generate REST API documentation from database schema
 * Infers API structure from tables, stored procedures, and conventions
 * @param schema Schema name to document (default: dbo)
 * @param baseUrl Base URL for API endpoints (default: /api/v1)
 * @param includeProcedures Include stored procedures as API endpoints (default: true)
 */
export async function generateApiDocumentation(
    schema: string = 'dbo',
    baseUrl: string = '/api/v1',
    includeProcedures: boolean = true
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        const endpoints: APIEndpoint[] = [];

        // Generate CRUD endpoints for each table
        const tablesResult = await pool
            .request()
            .input('schema', schemaName)
            .query<{ tableName: string }>(`
            SELECT t.name AS tableName
            FROM sys.tables t
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema
            ORDER BY t.name
        `);

        for (const tableRow of tablesResult.recordset) {
            const tableName = tableRow.tableName;

            // Get primary key column
            const pkResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .query<{ pkColumn: string }>(`
                SELECT c.name AS pkColumn
                FROM sys.indexes i
                INNER JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
                INNER JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
                WHERE i.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
                AND i.is_primary_key = 1
                ORDER BY ic.key_ordinal
            `);

            const pkColumn = pkResult.recordset[0]?.pkColumn || 'id';
            const resourceName = tableName.toLowerCase().replace(/_/g, '-');
            const tablePath = `${baseUrl}/${resourceName}`;

            // GET /api/v1/resource - List all records
            endpoints.push({
                method: 'GET',
                path: tablePath,
                summary: `List all ${tableName}`,
                description: `Retrieve a paginated list of all ${tableName} records with optional filtering and sorting.`,
                parameters: [
                    {
                        name: 'page',
                        in: 'query',
                        description: 'Page number (default: 1)',
                        required: false,
                        type: 'integer',
                        example: 1,
                    },
                    {
                        name: 'limit',
                        in: 'query',
                        description: 'Records per page (default: 20, max: 100)',
                        required: false,
                        type: 'integer',
                        example: 20,
                    },
                    {
                        name: 'sort',
                        in: 'query',
                        description: 'Sort field',
                        required: false,
                        type: 'string',
                        example: pkColumn,
                    },
                    {
                        name: 'order',
                        in: 'query',
                        description: 'Sort order (asc or desc)',
                        required: false,
                        type: 'string',
                        example: 'asc',
                    },
                ],
                requestBody: null,
                responses: [
                    {
                        statusCode: 200,
                        description: 'Successful response',
                        contentType: 'application/json',
                        schema: {
                            type: 'object',
                            properties: {
                                data: { type: 'array', items: { type: 'object' } },
                                meta: {
                                    type: 'object',
                                    properties: {
                                        page: { type: 'integer' },
                                        limit: { type: 'integer' },
                                        total: { type: 'integer' },
                                        totalPages: { type: 'integer' },
                                    },
                                },
                            },
                        },
                    },
                    {
                        statusCode: 400,
                        description: 'Bad request - invalid parameters',
                        contentType: 'application/json',
                        schema: {
                            type: 'object',
                            properties: {
                                error: { type: 'string' },
                                message: { type: 'string' },
                            },
                        },
                    },
                ],
                tags: [tableName],
            });

            // GET /api/v1/resource/{id} - Get single record
            endpoints.push({
                method: 'GET',
                path: `${tablePath}/{${pkColumn}}`,
                summary: `Get ${tableName} by ${pkColumn}`,
                description: `Retrieve a single ${tableName} record by its primary key.`,
                parameters: [
                    {
                        name: pkColumn,
                        in: 'path',
                        description: `${tableName} primary key`,
                        required: true,
                        type: 'string',
                    },
                ],
                requestBody: null,
                responses: [
                    {
                        statusCode: 200,
                        description: 'Successful response',
                        contentType: 'application/json',
                        schema: {
                            type: 'object',
                            properties: {
                                data: { type: 'object' },
                            },
                        },
                    },
                    {
                        statusCode: 404,
                        description: 'Resource not found',
                        contentType: 'application/json',
                        schema: {
                            type: 'object',
                            properties: {
                                error: { type: 'string' },
                                message: { type: 'string' },
                            },
                        },
                    },
                ],
                tags: [tableName],
            });

            // POST /api/v1/resource - Create record
            const columnData = await getTableColumns(pool, schemaName, tableName);
            // Writable columns: the server generates identity, computed and rowversion values.
            const createFields = columnData.filter((col) => !col.isGenerated);
            const requiredFields = createFields.filter((col) => !col.isNullable && !col.hasDefault);

            endpoints.push({
                method: 'POST',
                path: tablePath,
                summary: `Create ${tableName}`,
                description: `Create a new ${tableName} record.`,
                parameters: [],
                requestBody: {
                    description: `${tableName} object to create`,
                    contentType: 'application/json',
                    schema: {
                        type: 'object',
                        properties: createFields.reduce((acc, col) => {
                            acc[col.name] = { type: jsonSchemaType(col.dataType) };
                            return acc;
                        }, {} as Record<string, unknown>),
                        required: requiredFields.map((col) => col.name),
                    },
                },
                responses: [
                    {
                        statusCode: 201,
                        description: 'Resource created successfully',
                        contentType: 'application/json',
                        schema: {
                            type: 'object',
                            properties: {
                                data: { type: 'object' },
                            },
                        },
                    },
                    {
                        statusCode: 400,
                        description: 'Bad request - invalid data',
                        contentType: 'application/json',
                        schema: {
                            type: 'object',
                            properties: {
                                error: { type: 'string' },
                                message: { type: 'string' },
                                details: { type: 'array', items: { type: 'object' } },
                            },
                        },
                    },
                ],
                tags: [tableName],
            });

            // PUT /api/v1/resource/{id} - Update record
            endpoints.push({
                method: 'PUT',
                path: `${tablePath}/{${pkColumn}}`,
                summary: `Update ${tableName}`,
                description: `Update an existing ${tableName} record. All fields are optional and will be partially updated.`,
                parameters: [
                    {
                        name: pkColumn,
                        in: 'path',
                        description: `${tableName} primary key`,
                        required: true,
                        type: 'string',
                    },
                ],
                requestBody: {
                    description: `${tableName} fields to update`,
                    contentType: 'application/json',
                    schema: {
                        type: 'object',
                        properties: createFields.reduce((acc, col) => {
                            acc[col.name] = { type: jsonSchemaType(col.dataType) };
                            return acc;
                        }, {} as Record<string, unknown>),
                    },
                },
                responses: [
                    {
                        statusCode: 200,
                        description: 'Resource updated successfully',
                        contentType: 'application/json',
                        schema: {
                            type: 'object',
                            properties: {
                                data: { type: 'object' },
                            },
                        },
                    },
                    {
                        statusCode: 404,
                        description: 'Resource not found',
                        contentType: 'application/json',
                        schema: {
                            type: 'object',
                            properties: {
                                error: { type: 'string' },
                                message: { type: 'string' },
                            },
                        },
                    },
                ],
                tags: [tableName],
            });

            // DELETE /api/v1/resource/{id} - Delete record
            endpoints.push({
                method: 'DELETE',
                path: `${tablePath}/{${pkColumn}}`,
                summary: `Delete ${tableName}`,
                description: `Delete a ${tableName} record by its primary key.`,
                parameters: [
                    {
                        name: pkColumn,
                        in: 'path',
                        description: `${tableName} primary key`,
                        required: true,
                        type: 'string',
                    },
                ],
                requestBody: null,
                responses: [
                    {
                        statusCode: 204,
                        description: 'Resource deleted successfully',
                        contentType: 'application/json',
                        schema: {},
                    },
                    {
                        statusCode: 404,
                        description: 'Resource not found',
                        contentType: 'application/json',
                        schema: {
                            type: 'object',
                            properties: {
                                error: { type: 'string' },
                                message: { type: 'string' },
                            },
                        },
                    },
                ],
                tags: [tableName],
            });
        }

        // Generate endpoints for stored procedures
        if (includeProcedures) {
            const proceduresResult = await pool
                .request()
                .input('schema', schemaName)
                .query<{ procedureName: string }>(`
                SELECT p.name AS procedureName
                FROM sys.procedures p
                INNER JOIN sys.schemas s ON p.schema_id = s.schema_id
                WHERE s.name = @schema
                AND p.type IN ('P', 'FN', 'TF')
                AND p.name NOT LIKE 'sp_%'
                ORDER BY p.name
            `);

            for (const procRow of proceduresResult.recordset) {
                const procedureName = procRow.procedureName;
                const procResource = procedureName.toLowerCase().replace(/_/g, '-');
                const procPath = `${baseUrl}/${procResource}`;

                // Get procedure parameters
                const paramsResult = await pool
                    .request()
                    .input('schema', schemaName)
                    .input('procedure', procedureName)
                    .query<{ paramName: string; dataType: string; maxLength: number | null; isOutput: boolean; hasDefault: boolean }>(`
                    SELECT
                        p.name AS paramName,
                        UPPER(t.name) +
                            CASE 
                                WHEN t.name IN ('varchar', 'char', 'nvarchar', 'nchar') THEN '(' + 
                                    CASE WHEN p.max_length = -1 THEN 'MAX' WHEN t.name IN ('nvarchar', 'nchar') THEN CAST(p.max_length / 2 AS VARCHAR(10)) ELSE CAST(p.max_length AS VARCHAR(10)) END + ')'
                                WHEN t.name IN ('decimal', 'numeric') THEN '(' + CAST(p.precision AS VARCHAR(10)) + ',' + CAST(p.scale AS VARCHAR(10)) + ')'
                                ELSE ''
                            END AS dataType,
                        p.max_length,
                        p.is_output AS isOutput,
                        p.has_default_value AS hasDefault
                    FROM sys.parameters p
                    INNER JOIN sys.types t ON p.user_type_id = t.user_type_id
                    WHERE p.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@procedure))
                    ORDER BY p.parameter_id
                `);

                const parameters: APIParameter[] = [];
                const bodyFields: Record<string, unknown> = {};

                for (const paramRow of paramsResult.recordset) {
                    if (paramRow.isOutput) {
                        continue; // Skip output parameters for request
                    }

                    if (paramRow.paramName.startsWith('@')) {
                        const paramName = paramRow.paramName.substring(1);
                        const isRequired = !paramRow.hasDefault;

                        parameters.push({
                            name: paramName,
                            in: 'query',
                            description: `Procedure parameter: ${paramName}`,
                            required: isRequired,
                            type: jsonSchemaType(paramRow.dataType),
                        });

                        bodyFields[paramName] = {
                            type: jsonSchemaType(paramRow.dataType),
                        };
                    }
                }

                endpoints.push({
                    method: 'POST',
                    path: procPath,
                    summary: `Execute ${procedureName}`,
                    description: `Execute the stored procedure ${procedureName}`,
                    parameters: parameters.length > 0 ? [parameters[0]] : [], // Use query params for single parameter
                    requestBody: parameters.length > 1 ? {
                        description: 'Procedure parameters',
                        contentType: 'application/json',
                        schema: {
                            type: 'object',
                            properties: bodyFields,
                            required: parameters.filter((p) => p.required).map((p) => p.name),
                        },
                    } : null,
                    responses: [
                        {
                            statusCode: 200,
                            description: 'Procedure executed successfully',
                            contentType: 'application/json',
                            schema: {
                                type: 'object',
                                properties: {
                                    data: { type: 'object' },
                                },
                            },
                        },
                        {
                            statusCode: 400,
                            description: 'Bad request - invalid parameters',
                            contentType: 'application/json',
                            schema: {
                                type: 'object',
                                properties: {
                                    error: { type: 'string' },
                                    message: { type: 'string' },
                                },
                            },
                        },
                    ],
                    tags: ['Procedures'],
                });
            }
        }

        const apiDocumentation: APIDocumentation = {
            title: `${schemaName} API Documentation`,
            description: `RESTful API documentation automatically generated from ${schemaName} database schema`,
            version: '1.0.0',
            baseUrl,
            endpoints,
            generatedAt: new Date(),
        };

        return { success: true, data: apiDocumentation };
    } catch (err) {
        return mapSqlError(err);
    }
}

interface ApiColumn {
    name: string;
    dataType: string;
    isNullable: boolean;
    hasDefault: boolean;
    /** Identity, computed or rowversion: the client never sends it. */
    isGenerated: boolean;
}

async function getTableColumns(pool: Awaited<ReturnType<typeof getPool>>, schema: string, table: string): Promise<ApiColumn[]> {
    const result = await pool.request().input('schema', schema).input('table', table).query<{
        columnName: string;
        dataType: string;
        isNullable: boolean;
        hasDefault: boolean;
        isGenerated: boolean;
    }>(`
        SELECT
            c.name AS columnName,
            UPPER(t.name) +
                CASE
                    WHEN t.name IN ('varchar', 'char', 'nvarchar', 'nchar') THEN '(' +
                        CASE WHEN c.max_length = -1 THEN 'MAX' WHEN t.name IN ('nvarchar', 'nchar') THEN CAST(c.max_length / 2 AS VARCHAR(10)) ELSE CAST(c.max_length AS VARCHAR(10)) END + ')'
                    WHEN t.name IN ('decimal', 'numeric') THEN '(' + CAST(c.precision AS VARCHAR(10)) + ',' + CAST(c.scale AS VARCHAR(10)) + ')'
                    ELSE ''
                END AS dataType,
            c.is_nullable AS isNullable,
            CAST(CASE WHEN c.default_object_id <> 0 THEN 1 ELSE 0 END AS BIT) AS hasDefault,
            CAST(CASE WHEN c.is_identity = 1 OR c.is_computed = 1 OR t.name = 'timestamp' THEN 1 ELSE 0 END AS BIT) AS isGenerated
        FROM sys.columns c
        INNER JOIN sys.types t ON c.user_type_id = t.user_type_id
        WHERE c.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
        ORDER BY c.column_id
    `);

    return result.recordset.map((r) => ({
        name: r.columnName,
        dataType: r.dataType,
        isNullable: Boolean(r.isNullable),
        hasDefault: Boolean(r.hasDefault),
        isGenerated: Boolean(r.isGenerated),
    }));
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
