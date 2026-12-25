import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { generateApiDocumentation } from '../tools/apiDocumentationTools';
import { createEntityRelationshipDiagram } from '../tools/diagramTools';
import { generateSchemaDocumentation } from '../tools/documentationTools';
import { createMigrationScripts } from '../tools/migrationTools';
import { compareSchemas } from '../tools/schemaComparisonTools';
import { annotationsFor } from '../toolAnnotations';
import { formatResult } from './formatResult';

/** Documentation, diagrams, migrations and schema comparison. */
export function registerDocumentationTools(server: McpServer): void {
    server.registerTool(
        'generate_schema_documentation',
        {
            annotations: annotationsFor('generate_schema_documentation'),
            description: 'Generate comprehensive schema documentation with tables, views, columns, and relationships',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name to document (default: all schemas)'),
                includeViews: z.boolean().optional().describe('Include views in documentation (default: true)'),
            }),
        },
        async ({ schema, includeViews }) =>
            formatResult(await generateSchemaDocumentation(schema, includeViews))
    );

    server.registerTool(
        'create_entity_relationship_diagram',
        {
            annotations: annotationsFor('create_entity_relationship_diagram'),
            description: 'Create entity relationship diagram in Mermaid, PlantUML, or DOT format',
            inputSchema: z.object({
                schema: z.string().describe('Schema name to diagram'),
                format: z.enum(['mermaid', 'plantuml', 'dot']).optional().describe('Diagram format (default: mermaid)'),
                includeViews: z.boolean().optional().describe('Include views in diagram (default: false)'),
            }),
        },
        async ({ schema, format, includeViews }) =>
            formatResult(await createEntityRelationshipDiagram(schema, format, includeViews))
    );

    server.registerTool(
        'generate_api_documentation',
        {
            annotations: annotationsFor('generate_api_documentation'),
            description: 'Generate REST API documentation from database schema with inferred endpoints and schemas',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name to document (default: dbo)'),
                baseUrl: z.string().optional().describe('Base URL for API endpoints (default: /api/v1)'),
                includeProcedures: z.boolean().optional().describe('Include stored procedures as API endpoints (default: true)'),
            }),
        },
        async ({ schema, baseUrl, includeProcedures }) =>
            formatResult(await generateApiDocumentation(schema, baseUrl, includeProcedures))
    );

    server.registerTool(
        'create_migration_scripts',
        {
            annotations: annotationsFor('create_migration_scripts'),
            description: 'Generate migration scripts for schema changes with up/down migrations',
            inputSchema: z.object({
                changes: z.array(z.object({
                    tableName: z.string().describe('Table name'),
                    changeType: z.enum(['added', 'modified', 'removed']).describe('Change type'),
                    columnChanges: z.array(z.object({
                        columnName: z.string().describe('Column name'),
                        changeType: z.enum(['added', 'modified', 'removed']).describe('Change type'),
                        oldDefinition: z.object({
                            dataType: z.string(),
                            isNullable: z.boolean(),
                            defaultValue: z.string().nullable(),
                            maxLength: z.number().nullable(),
                        }).optional(),
                        newDefinition: z.object({
                            dataType: z.string(),
                            isNullable: z.boolean(),
                            defaultValue: z.string().nullable(),
                            maxLength: z.number().nullable(),
                        }).optional(),
                    })),
                    indexChanges: z.array(z.object({
                        indexName: z.string(),
                        changeType: z.enum(['added', 'removed']),
                        definition: z.string().optional(),
                    })),
                    constraintChanges: z.array(z.object({
                        constraintName: z.string(),
                        changeType: z.enum(['added', 'removed', 'modified']),
                        definition: z.string().optional(),
                    })),
                })).describe('Array of table changes to generate migration scripts for'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ changes, schema }) => formatResult(await createMigrationScripts(changes, schema))
    );

    server.registerTool(
        'compare_schemas',
        {
            annotations: annotationsFor('compare_schemas'),
            description: 'Compare two schemas to identify differences in tables, views, and procedures',
            inputSchema: z.object({
                sourceSchema: z.string().optional().describe('Source schema name (default: dbo)'),
                targetSchema: z.string().optional().describe('Target schema name (default: dbo)'),
                targetDatabase: z.string().optional().describe('Target database name (default: same as current)'),
            }),
        },
        async ({ sourceSchema, targetSchema, targetDatabase }) =>
            formatResult(await compareSchemas(sourceSchema, targetSchema, targetDatabase))
    );
}
