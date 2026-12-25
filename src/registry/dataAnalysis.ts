import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { invalidateCache } from '../cache/schemaCache';
import { getColumnDistribution } from '../tools/columnTools';
import { validateDataIntegrity } from '../tools/dataIntegrityTools';
import { getDataProfile } from '../tools/dataProfileTools';
import { exportTableData } from '../tools/exportTools';
import { executeReadQuery } from '../tools/queryTools';
import { analyzeTable } from '../tools/tableAnalysisTools';
import { getTableIndexes } from '../tools/tableIndexTools';
import { getTableStatistics } from '../tools/tableStatisticsTools';
import { annotationsFor } from '../toolAnnotations';
import { formatResult } from './formatResult';

/** Querying, export and data analysis. */
export function registerDataAnalysisTools(server: McpServer): void {
    server.registerTool(
        'execute_read_query',
        {
            annotations: annotationsFor('execute_read_query'),
            description: 'Execute a read-only SQL SELECT query (automatically validated and row-limited)',
            inputSchema: z.object({
                sqlQuery: z.string().describe('T-SQL SELECT query to execute'),
            }),
        },
        async ({ sqlQuery }) => formatResult(await executeReadQuery(sqlQuery))
    );

    server.registerTool(
        'export_table_data',
        {
            annotations: annotationsFor('export_table_data'),
            description: 'Export table data to JSON or CSV format',
            inputSchema: z.object({
                tableName: z.string().describe('Name of the table'),
                format: z.enum(['json', 'csv']).describe('Export format'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                whereClause: z
                    .string()
                    .optional()
                    .describe('Optional WHERE clause to filter data'),
                limit: z
                    .number()
                    .int()
                    .positive()
                    .optional()
                    .describe('Maximum number of rows to export (default: 1000)'),
            }),
        },
        async ({ tableName, format, schema, whereClause, limit }) =>
            formatResult(await exportTableData(tableName, format, schema, whereClause, limit))
    );

    server.registerTool(
        'clear_cache',
        { description: 'Clear the schema metadata cache to force fresh data from the database', annotations: annotationsFor('clear_cache') },
        async () => {
            invalidateCache();
            return {
                content: [
                    { type: 'text' as const, text: 'Cache cleared successfully.' },
                ],
            };
        }
    );

    server.registerTool(
        'get_table_statistics',
        {
            annotations: annotationsFor('get_table_statistics'),
            description: 'Get table statistics including row count, size, and timestamps',
            inputSchema: z.object({
                tableName: z.string().describe('Name of the table'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ tableName, schema }) =>
            formatResult(await getTableStatistics(tableName, schema))
    );

    server.registerTool(
        'get_table_indexes',
        {
            annotations: annotationsFor('get_table_indexes'),
            description: 'Get all indexes for a table with column details',
            inputSchema: z.object({
                tableName: z.string().describe('Name of the table'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ tableName, schema }) =>
            formatResult(await getTableIndexes(tableName, schema))
    );

    server.registerTool(
        'analyze_table',
        {
            annotations: annotationsFor('analyze_table'),
            description: 'Analyze table data to get distribution statistics for each column',
            inputSchema: z.object({
                tableName: z.string().describe('Name of the table'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
            }),
        },
        async ({ tableName, schema }) => formatResult(await analyzeTable(tableName, schema))
    );

    server.registerTool(
        'get_column_distribution',
        {
            annotations: annotationsFor('get_column_distribution'),
            description: 'Get detailed distribution statistics for a specific column',
            inputSchema: z.object({
                tableName: z.string().describe('Name of the table'),
                columnName: z.string().describe('Name of the column'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                topN: z.number().int().positive().optional().describe('Number of top values to return (default: 20)'),
                includeHistogram: z.boolean().optional().describe('Include histogram analysis (default: false)'),
            }),
        },
        async ({ tableName, columnName, schema, topN, includeHistogram }) =>
            formatResult(await getColumnDistribution(tableName, columnName, schema, topN, includeHistogram))
    );

    server.registerTool(
        'validate_data_integrity',
        {
            annotations: annotationsFor('validate_data_integrity'),
            description:
                'Validate data integrity for a table: orphan rows under untrusted or disabled foreign keys, fully duplicated rows, NULL counts in nullable columns',
            inputSchema: z.object({
                tableName: z.string().describe('Name of the table'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                checkFK: z.boolean().optional().describe('Check foreign key violations (default: true)'),
                checkDuplicates: z.boolean().optional().describe('Check duplicate records (default: true)'),
                checkNulls: z.boolean().optional().describe('Check null violations (default: true)'),
            }),
        },
        async ({ tableName, schema, checkFK, checkDuplicates, checkNulls }) =>
            formatResult(await validateDataIntegrity(tableName, schema, checkFK, checkDuplicates, checkNulls))
    );

    server.registerTool(
        'get_data_profile',
        {
            annotations: annotationsFor('get_data_profile'),
            description: 'Get comprehensive data profile for a table including quality metrics',
            inputSchema: z.object({
                tableName: z.string().describe('Name of the table'),
                schema: z.string().optional().describe('Schema name (default: dbo)'),
                sampleSize: z.number().int().positive().optional().describe('Number of rows to sample (default: 10000)'),
            }),
        },
        async ({ tableName, schema, sampleSize }) =>
            formatResult(await getDataProfile(tableName, schema, sampleSize))
    );
}
