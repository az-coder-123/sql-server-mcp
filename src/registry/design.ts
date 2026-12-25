import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { analyzeSchemaChangeImpact } from '../tools/changeImpactTools';
import { getTableDependencies } from '../tools/dependencyTools';
import { analyzeNormalizationLevel, detectCircularDependencies } from '../tools/designAnalysisTools';
import { analyzeQueryPerformance, suggestIndexOptimizations } from '../tools/performanceAnalysisTools';
import { listTriggers } from '../tools/triggerTools';
import { findUnusedStoredProcedures } from '../tools/unusedProcedureTools';
import { getColumnUsage } from '../tools/usageTools';
import { annotationsFor } from '../toolAnnotations';
import { formatResult } from './formatResult';

/** Dependencies, performance and design analysis. */
export function registerDesignTools(server: McpServer): void {
    server.registerTool(
        'get_table_dependencies',
        {
            annotations: annotationsFor('get_table_dependencies'),
            description: 'Get full dependency map for a table (what it depends on and what depends on it)',
            inputSchema: z.object({
                tableName: z.string().describe('Name of the table'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ tableName, schema }) =>
            formatResult(await getTableDependencies(tableName, schema))
    );

    server.registerTool(
        'get_column_usage',
        {
            annotations: annotationsFor('get_column_usage'),
            description: 'Get detailed usage information for a specific column (views, procedures, foreign keys, indexes)',
            inputSchema: z.object({
                tableName: z.string().describe('Name of the table'),
                columnName: z.string().describe('Name of the column'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ tableName, columnName, schema }) =>
            formatResult(await getColumnUsage(tableName, columnName, schema))
    );

    server.registerTool(
        'suggest_index_optimizations',
        {
            annotations: annotationsFor('suggest_index_optimizations'),
            description: 'Analyze and suggest index improvements including missing, unused, and fragmented indexes',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                topN: z.number().int().positive().optional().describe('Number of recommendations to return (default: 10)'),
            }),
        },
        async ({ schema, topN }) => formatResult(await suggestIndexOptimizations(schema, topN))
    );

    server.registerTool(
        'analyze_query_performance',
        {
            annotations: annotationsFor('analyze_query_performance'),
            description: 'Analyze query performance using execution statistics DMVs to find slow queries and bottlenecks',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                topN: z.number().int().positive().optional().describe('Number of results to return (default: 10)'),
            }),
        },
        async ({ schema, topN }) => formatResult(await analyzeQueryPerformance(schema, topN))
    );

    server.registerTool(
        'detect_circular_dependencies',
        {
            annotations: annotationsFor('detect_circular_dependencies'),
            description: 'Detect circular dependencies in foreign key relationships',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ schema }) => formatResult(await detectCircularDependencies(schema))
    );

    server.registerTool(
        'analyze_normalization_level',
        {
            annotations: annotationsFor('analyze_normalization_level'),
            description: 'Analyze normalization level of tables using heuristic approach (1NF, 2NF, 3NF detection)',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                tableName: z.string().optional().describe('Specific table to analyze (default: all tables)'),
            }),
        },
        async ({ schema, tableName }) => formatResult(await analyzeNormalizationLevel(schema, tableName))
    );

    server.registerTool(
        'analyze_schema_change_impact',
        {
            annotations: annotationsFor('analyze_schema_change_impact'),
            description: 'Analyze impact of schema changes by finding all dependent objects',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                tableName: z.string().describe('Table name to analyze impact for'),
            }),
        },
        async ({ schema, tableName }) => formatResult(await analyzeSchemaChangeImpact(schema, tableName))
    );

    server.registerTool(
        'find_unused_stored_procedures',
        {
            annotations: annotationsFor('find_unused_stored_procedures'),
            description: 'Find stored procedures that are not executed recently or never executed',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                unusedDays: z.number().int().positive().optional().describe('Number of days to consider as unused (default: 30)'),
            }),
        },
        async ({ schema, unusedDays }) => formatResult(await findUnusedStoredProcedures(schema, unusedDays))
    );

    server.registerTool(
        'list_triggers',
        {
            annotations: annotationsFor('list_triggers'),
            description: 'List all triggers in the database with details and dependencies',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ schema }) => formatResult(await listTriggers(schema))
    );
}
