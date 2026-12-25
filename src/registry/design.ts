import { z } from 'zod';

import { analyzeSchemaChangeImpact } from '../tools/changeImpactTools';
import { getTableDependencies } from '../tools/dependencyTools';
import { analyzeNormalizationLevel, detectCircularDependencies } from '../tools/designAnalysisTools';
import { analyzeQueryPerformance, suggestIndexOptimizations } from '../tools/performanceAnalysisTools';
import { listTriggers } from '../tools/triggerTools';
import { findUnusedStoredProcedures } from '../tools/unusedProcedureTools';
import { getColumnUsage } from '../tools/usageTools';
import { formatResult } from './formatResult';
import { tool, ToolDefinition } from './tool';

/** Dependencies, performance and design analysis. */
export const designTools: ToolDefinition[] = [
    tool(
        'get_table_dependencies',
        {
            description: 'Get full dependency map for a table (what it depends on and what depends on it)',
            inputSchema: z.object({
                tableName: z.string().describe('Name of the table'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ tableName, schema }) =>
            formatResult(await getTableDependencies(tableName, schema))
    ),

    tool(
        'get_column_usage',
        {
            description: 'Get detailed usage information for a specific column (views, procedures, foreign keys, indexes). Modules that are not schema-bound are matched by the column name in their definition',
            inputSchema: z.object({
                tableName: z.string().describe('Name of the table'),
                columnName: z.string().describe('Name of the column'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ tableName, columnName, schema }) =>
            formatResult(await getColumnUsage(tableName, columnName, schema))
    ),

    tool(
        'suggest_index_optimizations',
        {
            description: 'Analyze and suggest index improvements including missing, unused, and fragmented indexes',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                topN: z.number().int().positive().optional().describe('Number of recommendations to return (default: 10)'),
            }),
        },
        async ({ schema, topN }) => formatResult(await suggestIndexOptimizations(schema, topN))
    ),

    tool(
        'analyze_query_performance',
        {
            description: 'Analyze query performance using execution statistics DMVs to find slow queries and bottlenecks',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                topN: z.number().int().positive().optional().describe('Number of results to return (default: 10)'),
            }),
        },
        async ({ schema, topN }) => formatResult(await analyzeQueryPerformance(schema, topN))
    ),

    tool(
        'detect_circular_dependencies',
        {
            description: 'Detect circular dependencies in foreign key relationships: each cycle lists its tables and the foreign keys between them',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ schema }) => formatResult(await detectCircularDependencies(schema))
    ),

    tool(
        'analyze_normalization_level',
        {
            description: 'Analyze normalization level of tables using heuristic approach (1NF, 2NF, 3NF detection)',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                tableName: z.string().optional().describe('Specific table to analyze (default: all tables)'),
            }),
        },
        async ({ schema, tableName }) => formatResult(await analyzeNormalizationLevel(schema, tableName))
    ),

    tool(
        'analyze_schema_change_impact',
        {
            description: 'Analyze impact of schema changes by finding all dependent objects',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                tableName: z.string().describe('Table name to analyze impact for'),
            }),
        },
        async ({ schema, tableName }) => formatResult(await analyzeSchemaChangeImpact(schema, tableName))
    ),

    tool(
        'find_unused_stored_procedures',
        {
            description: 'Find stored procedures that are not executed recently or never executed',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                unusedDays: z.number().int().positive().optional().describe('Number of days to consider as unused (default: 30)'),
            }),
        },
        async ({ schema, unusedDays }) => formatResult(await findUnusedStoredProcedures(schema, unusedDays))
    ),

    tool(
        'list_triggers',
        {
            description: 'List all triggers in the database with details and dependencies',
            inputSchema: z.object({
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ schema }) => formatResult(await listTriggers(schema))
    ),
];
