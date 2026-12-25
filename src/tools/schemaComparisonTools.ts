import { getPool } from '../config/database';
import {
    ColumnChange,
    ColumnDefinition,
    ComparisonSummary,
    ConstraintChange,
    IndexChange,
    ProcedureChange,
    SchemaComparison,
    TableChange,
    ToolResult,
    ViewChange,
} from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier } from '../utils/sqlQuote';

/**
 * Compare two schemas (or same schema in different databases) to identify differences
 * @param sourceSchema Source schema name (default: dbo)
 * @param targetSchema Target schema name (default: dbo)
 * @param targetDatabase Target database name (default: same as current)
 */
export async function compareSchemas(
    sourceSchema: string = 'dbo',
    targetSchema: string = 'dbo',
    targetDatabase?: string
): Promise<ToolResult> {
    try {
        const sourceSchemaName = sourceSchema || 'dbo';
        const targetSchemaName = targetSchema || 'dbo';
        const pool = await getPool();

        // Get source tables
        const sourceTablesResult = await pool
            .request()
            .input('schema', sourceSchemaName)
            .query<{ tableName: string }>(`
            SELECT name AS tableName
            FROM sys.tables t
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema
            ORDER BY name
        `);

        const sourceTables = new Set(sourceTablesResult.recordset.map((r: { tableName: string }) => r.tableName));

        // Get target tables
        let targetTablesQuery: { recordset: Array<{ tableName: string }> };
        if (targetDatabase) {
            targetTablesQuery = await pool
                .request()
                .input('targetDb', targetDatabase)
                .input('targetSchema', targetSchemaName)
                .query(`
                SELECT name AS tableName
                FROM ${quoteIdentifier(targetDatabase)}.sys.tables t
                INNER JOIN ${quoteIdentifier(targetDatabase)}.sys.schemas s ON t.schema_id = s.schema_id
                WHERE s.name = @targetSchema
                ORDER BY name
            `);
        } else {
            targetTablesQuery = await pool
                .request()
                .input('schema', targetSchemaName)
                .query(`
                SELECT name AS tableName
                FROM sys.tables t
                INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
                WHERE s.name = @schema
                ORDER BY name
            `);
        }

        const targetTables = new Set(targetTablesQuery.recordset.map((r: { tableName: string }) => r.tableName));

        const tableChanges: TableChange[] = [];

        // Compare tables
        for (const tableName of sourceTables) {
            if (!targetTables.has(tableName)) {
                tableChanges.push({
                    tableName,
                    changeType: 'removed',
                    columnChanges: [],
                    indexChanges: [],
                    constraintChanges: [],
                });
            } else {
                // Table exists in both, check for modifications
                const columnChanges = await compareColumns(pool, sourceSchemaName, targetSchemaName, tableName, targetDatabase);
                const indexChanges = await compareIndexes(pool, sourceSchemaName, targetSchemaName, tableName, targetDatabase);
                const constraintChanges = await compareConstraints(
                    pool,
                    sourceSchemaName,
                    targetSchemaName,
                    tableName,
                    targetDatabase
                );

                if (columnChanges.length > 0 || indexChanges.length > 0 || constraintChanges.length > 0) {
                    tableChanges.push({
                        tableName,
                        changeType: 'modified',
                        columnChanges,
                        indexChanges,
                        constraintChanges,
                    });
                }
            }
        }

        for (const tableName of targetTables) {
            if (!sourceTables.has(tableName)) {
                tableChanges.push({
                    tableName,
                    changeType: 'added',
                    columnChanges: [],
                    indexChanges: [],
                    constraintChanges: [],
                });
            }
        }

        // Compare views
        const viewChanges = await compareViews(pool, sourceSchemaName, targetSchemaName, targetDatabase);

        // Compare procedures
        const procedureChanges = await compareProcedures(pool, sourceSchemaName, targetSchemaName, targetDatabase);

        // Generate summary
        const summary: ComparisonSummary = {
            tablesAdded: tableChanges.filter((t) => t.changeType === 'added').length,
            tablesModified: tableChanges.filter((t) => t.changeType === 'modified').length,
            tablesRemoved: tableChanges.filter((t) => t.changeType === 'removed').length,
            viewsAdded: viewChanges.filter((v) => v.changeType === 'added').length,
            viewsModified: viewChanges.filter((v) => v.changeType === 'modified').length,
            viewsRemoved: viewChanges.filter((v) => v.changeType === 'removed').length,
            proceduresAdded: procedureChanges.filter((p) => p.changeType === 'added').length,
            proceduresModified: procedureChanges.filter((p) => p.changeType === 'modified').length,
            proceduresRemoved: procedureChanges.filter((p) => p.changeType === 'removed').length,
        };

        const comparison: SchemaComparison = {
            sourceSchema: sourceSchemaName,
            targetSchema: targetSchemaName,
            comparisonDate: new Date(),
            summary,
            tableChanges,
            viewChanges,
            procedureChanges,
        };

        return { success: true, data: comparison };
    } catch (err) {
        return mapSqlError(err);
    }
}

async function compareColumns(
    pool: any,
    sourceSchema: string,
    targetSchema: string,
    tableName: string,
    targetDatabase?: string
): Promise<ColumnChange[]> {
    const columnChanges: ColumnChange[] = [];

    // Get source columns
    const sourceColsResult = await pool
        .request()
        .input('schema', sourceSchema)
        .input('table', tableName)
        .query(`
        SELECT
            c.name AS columnName,
            UPPER(t.name) +
                CASE 
                    WHEN t.name IN ('varchar', 'char', 'nvarchar', 'nchar') THEN '(' + 
                        CASE WHEN c.max_length = -1 THEN 'MAX' ELSE CAST(c.max_length AS VARCHAR(10)) END + ')'
                    WHEN t.name IN ('decimal', 'numeric') THEN '(' + CAST(c.precision AS VARCHAR(10)) + ',' + CAST(c.scale AS VARCHAR(10)) + ')'
                    ELSE ''
                END AS dataType,
            c.is_nullable,
            dc.definition AS defaultValue,
            c.max_length AS maxLength
        FROM sys.columns c
        INNER JOIN sys.types t ON c.user_type_id = t.user_type_id
        LEFT JOIN sys.default_constraints dc ON c.default_object_id = dc.object_id
        WHERE c.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
        ORDER BY c.column_id
    `);

    const sourceColumns = new Map<string, ColumnDefinition>(
        (sourceColsResult as { recordset: Array<{ columnName: string; dataType: string; isNullable: number; defaultValue: string | null; maxLength: number | null }> }).recordset.map((r: { columnName: string; dataType: string; isNullable: number; defaultValue: string | null; maxLength: number | null }) => [
            r.columnName,
            {
                dataType: r.dataType,
                isNullable: r.isNullable === 1,
                defaultValue: r.defaultValue,
                maxLength: r.maxLength === -1 ? null : r.maxLength,
            },
        ])
    );

    // Get target columns
    let targetColsResult: { recordset: Array<{ columnName: string; dataType: string; isNullable: number; defaultValue: string | null; maxLength: number | null }> };
    if (targetDatabase) {
        targetColsResult = await pool
            .request()
            .input('targetDb', targetDatabase)
            .input('targetSchema', targetSchema)
            .input('targetTable', tableName)
            .query(`
            SELECT
                c.name AS columnName,
                UPPER(t.name) +
                    CASE 
                        WHEN t.name IN ('varchar', 'char', 'nvarchar', 'nchar') THEN '(' + 
                            CASE WHEN c.max_length = -1 THEN 'MAX' ELSE CAST(c.max_length AS VARCHAR(10)) END + ')'
                        WHEN t.name IN ('decimal', 'numeric') THEN '(' + CAST(c.precision AS VARCHAR(10)) + ',' + CAST(c.scale AS VARCHAR(10)) + ')'
                        ELSE ''
                    END AS dataType,
                c.is_nullable,
                dc.definition AS defaultValue,
                c.max_length AS maxLength
            FROM ${quoteIdentifier(targetDatabase)}.sys.columns c
            INNER JOIN ${quoteIdentifier(targetDatabase)}.sys.types t ON c.user_type_id = t.user_type_id
            LEFT JOIN ${quoteIdentifier(targetDatabase)}.sys.default_constraints dc ON c.default_object_id = dc.object_id
            WHERE c.object_id = OBJECT_ID(QUOTENAME(@targetSchema) + '.' + QUOTENAME(@targetTable))
            ORDER BY c.column_id
        `);
    } else {
        targetColsResult = await pool
            .request()
            .input('schema', targetSchema)
            .input('table', tableName)
            .query(`
            SELECT
                c.name AS columnName,
                UPPER(t.name) +
                    CASE 
                        WHEN t.name IN ('varchar', 'char', 'nvarchar', 'nchar') THEN '(' + 
                            CASE WHEN c.max_length = -1 THEN 'MAX' ELSE CAST(c.max_length AS VARCHAR(10)) END + ')'
                        WHEN t.name IN ('decimal', 'numeric') THEN '(' + CAST(c.precision AS VARCHAR(10)) + ',' + CAST(c.scale AS VARCHAR(10)) + ')'
                        ELSE ''
                    END AS dataType,
                c.is_nullable,
                dc.definition AS defaultValue,
                c.max_length AS maxLength
            FROM sys.columns c
            INNER JOIN sys.types t ON c.user_type_id = t.user_type_id
            LEFT JOIN sys.default_constraints dc ON c.default_object_id = dc.object_id
            WHERE c.object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
            ORDER BY c.column_id
        `);
    }

    const targetColumns = new Map<string, ColumnDefinition>(
        targetColsResult.recordset.map((r: { columnName: string; dataType: string; isNullable: number; defaultValue: string | null; maxLength: number | null }) => [
            r.columnName,
            {
                dataType: r.dataType,
                isNullable: r.isNullable === 1,
                defaultValue: r.defaultValue,
                maxLength: r.maxLength === -1 ? null : r.maxLength,
            },
        ])
    );

    // Compare columns
    for (const [colName, sourceDef] of sourceColumns) {
        const targetDef = targetColumns.get(colName);
        if (!targetDef) {
            columnChanges.push({
                columnName: colName,
                changeType: 'removed',
                oldDefinition: sourceDef,
            });
        } else if (!isColumnDefinitionEqual(sourceDef, targetDef)) {
            columnChanges.push({
                columnName: colName,
                changeType: 'modified',
                oldDefinition: sourceDef,
                newDefinition: targetDef,
            });
        }
    }

    for (const [colName, targetDef] of targetColumns) {
        if (!sourceColumns.has(colName)) {
            columnChanges.push({
                columnName: colName,
                changeType: 'added',
                newDefinition: targetDef,
            });
        }
    }

    return columnChanges;
}

function isColumnDefinitionEqual(a: ColumnDefinition, b: ColumnDefinition): boolean {
    return (
        a.dataType === b.dataType &&
        a.isNullable === b.isNullable &&
        a.defaultValue === b.defaultValue &&
        a.maxLength === b.maxLength
    );
}

async function compareIndexes(
    pool: any,
    sourceSchema: string,
    targetSchema: string,
    tableName: string,
    targetDatabase?: string
): Promise<IndexChange[]> {
    const indexChanges: IndexChange[] = [];

    // Get source indexes
    const sourceIdxsResult = await pool
        .request()
        .input('schema', sourceSchema)
        .input('table', tableName)
        .query(`
        SELECT i.name AS indexName,
            'CREATE ' + CASE WHEN i.is_unique = 1 THEN 'UNIQUE ' ELSE '' END +
            i.type_desc + ' INDEX [' + i.name + '] ON [' + s.name + '].[' + t.name + '] (' +
            STUFF((
                SELECT ', [' + c.name + ']' + 
                    CASE WHEN ic.is_descending_key = 1 THEN ' DESC' ELSE ' ASC' END
                FROM sys.index_columns ic
                INNER JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
                WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id
                ORDER BY ic.key_ordinal
                FOR XML PATH('')
            ), 1, 2, '') + ')' AS definition
        FROM sys.indexes i
        INNER JOIN sys.tables t ON i.object_id = t.object_id
        INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
        WHERE i.type_desc <> 'HEAP'
        AND s.name = @schema AND t.name = @table
    `);

    const sourceIndexes = new Map<string, string>(
        (sourceIdxsResult as { recordset: Array<{ indexName: string; definition: string }> }).recordset.map((r: { indexName: string; definition: string }) => [r.indexName, r.definition])
    );

    // Get target indexes
    let targetIdxsResult: { recordset: Array<{ indexName: string; definition: string }> };
    if (targetDatabase) {
        targetIdxsResult = await pool
            .request()
            .input('targetDb', targetDatabase)
            .input('targetSchema', targetSchema)
            .input('targetTable', tableName)
            .query(`
            SELECT i.name AS indexName,
                'CREATE ' + CASE WHEN i.is_unique = 1 THEN 'UNIQUE ' ELSE '' END +
                i.type_desc + ' INDEX [' + i.name + '] ON [' + s.name + '].[' + t.name + '] (' +
                STUFF((
                    SELECT ', [' + c.name + ']' + 
                        CASE WHEN ic.is_descending_key = 1 THEN ' DESC' ELSE ' ASC' END
                    FROM ${quoteIdentifier(targetDatabase)}.sys.index_columns ic
                    INNER JOIN ${quoteIdentifier(targetDatabase)}.sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
                    WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id
                    ORDER BY ic.key_ordinal
                    FOR XML PATH('')
                ), 1, 2, '') + ')' AS definition
            FROM ${quoteIdentifier(targetDatabase)}.sys.indexes i
            INNER JOIN ${quoteIdentifier(targetDatabase)}.sys.tables t ON i.object_id = t.object_id
            INNER JOIN ${quoteIdentifier(targetDatabase)}.sys.schemas s ON t.schema_id = s.schema_id
            WHERE i.type_desc <> 'HEAP'
            AND s.name = @targetSchema AND t.name = @targetTable
        `);
    } else {
        targetIdxsResult = await pool
            .request()
            .input('schema', targetSchema)
            .input('table', tableName)
            .query(`
            SELECT i.name AS indexName,
                'CREATE ' + CASE WHEN i.is_unique = 1 THEN 'UNIQUE ' ELSE '' END +
                i.type_desc + ' INDEX [' + i.name + '] ON [' + s.name + '].[' + t.name + '] (' +
                STUFF((
                    SELECT ', [' + c.name + ']' + 
                        CASE WHEN ic.is_descending_key = 1 THEN ' DESC' ELSE ' ASC' END
                    FROM sys.index_columns ic
                    INNER JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
                    WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id
                    ORDER BY ic.key_ordinal
                    FOR XML PATH('')
                ), 1, 2, '') + ')' AS definition
            FROM sys.indexes i
            INNER JOIN sys.tables t ON i.object_id = t.object_id
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE i.type_desc <> 'HEAP'
            AND s.name = @schema AND t.name = @table
        `);
    }

    const targetIndexes = new Map<string, string>(
        targetIdxsResult.recordset.map((r: { indexName: string; definition: string }) => [r.indexName, r.definition])
    );

    // Compare indexes
    for (const [idxName, sourceDef] of sourceIndexes) {
        const targetDef = targetIndexes.get(idxName);
        if (!targetDef) {
            indexChanges.push({
                indexName: idxName,
                changeType: 'removed',
                definition: sourceDef,
            });
        } else if (sourceDef !== targetDef) {
            // Index modified - represented as remove + add
            indexChanges.push({ indexName: idxName, changeType: 'removed', definition: sourceDef });
            indexChanges.push({ indexName: `${idxName}_new`, changeType: 'added', definition: targetDef });
        }
    }

    for (const [idxName, targetDef] of targetIndexes) {
        if (!sourceIndexes.has(idxName) && !idxName.endsWith('_new')) {
            indexChanges.push({
                indexName: idxName,
                changeType: 'added',
                definition: targetDef,
            });
        }
    }

    return indexChanges;
}

async function compareConstraints(
    pool: any,
    sourceSchema: string,
    targetSchema: string,
    tableName: string,
    targetDatabase?: string
): Promise<ConstraintChange[]> {
    // Simplified constraint comparison - comparing names only for now
    const constraintChanges: ConstraintChange[] = [];

    const sourceConstrsResult = await pool
        .request()
        .input('schema', sourceSchema)
        .input('table', tableName)
        .query(`
        SELECT c.name AS constraintName,
            CASE 
                WHEN fk.name IS NOT NULL THEN 'FOREIGN KEY'
                WHEN pk.name IS NOT NULL THEN 'PRIMARY KEY'
                WHEN uq.name IS NOT NULL THEN 'UNIQUE'
                WHEN ck.name IS NOT NULL THEN 'CHECK'
                ELSE 'UNKNOWN'
            END AS definition
        FROM sys.objects c
        LEFT JOIN sys.foreign_keys fk ON c.object_id = fk.object_id
        LEFT JOIN sys.key_constraints pk ON c.object_id = pk.object_id AND pk.type = 'PK'
        LEFT JOIN sys.key_constraints uq ON c.object_id = uq.object_id AND uq.type = 'UQ'
        LEFT JOIN sys.check_constraints ck ON c.object_id = ck.object_id
        WHERE c.parent_object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
        AND c.type IN ('PK', 'F', 'UQ', 'C')
    `);

    const sourceConstraints = new Map<string, string>(
        (sourceConstrsResult as { recordset: Array<{ constraintName: string; definition: string }> }).recordset.map((r: { constraintName: string; definition: string }) => [r.constraintName, r.definition])
    );

    let targetConstrsResult: { recordset: Array<{ constraintName: string; definition: string }> };
    if (targetDatabase) {
        targetConstrsResult = await pool
            .request()
            .input('targetDb', targetDatabase)
            .input('targetSchema', targetSchema)
            .input('targetTable', tableName)
            .query(`
            SELECT c.name AS constraintName,
                CASE 
                    WHEN fk.name IS NOT NULL THEN 'FOREIGN KEY'
                    WHEN pk.name IS NOT NULL THEN 'PRIMARY KEY'
                    WHEN uq.name IS NOT NULL THEN 'UNIQUE'
                    WHEN ck.name IS NOT NULL THEN 'CHECK'
                    ELSE 'UNKNOWN'
                END AS definition
            FROM ${quoteIdentifier(targetDatabase)}.sys.objects c
            LEFT JOIN ${quoteIdentifier(targetDatabase)}.sys.foreign_keys fk ON c.object_id = fk.object_id
            LEFT JOIN ${quoteIdentifier(targetDatabase)}.sys.key_constraints pk ON c.object_id = pk.object_id AND pk.type = 'PK'
            LEFT JOIN ${quoteIdentifier(targetDatabase)}.sys.key_constraints uq ON c.object_id = uq.object_id AND uq.type = 'UQ'
            LEFT JOIN ${quoteIdentifier(targetDatabase)}.sys.check_constraints ck ON c.object_id = ck.object_id
            WHERE c.parent_object_id = OBJECT_ID(QUOTENAME(@targetSchema) + '.' + QUOTENAME(@targetTable))
            AND c.type IN ('PK', 'F', 'UQ', 'C')
        `);
    } else {
        targetConstrsResult = await pool
            .request()
            .input('schema', targetSchema)
            .input('table', tableName)
            .query(`
            SELECT c.name AS constraintName,
                CASE 
                    WHEN fk.name IS NOT NULL THEN 'FOREIGN KEY'
                    WHEN pk.name IS NOT NULL THEN 'PRIMARY KEY'
                    WHEN uq.name IS NOT NULL THEN 'UNIQUE'
                    WHEN ck.name IS NOT NULL THEN 'CHECK'
                    ELSE 'UNKNOWN'
                END AS definition
            FROM sys.objects c
            LEFT JOIN sys.foreign_keys fk ON c.object_id = fk.object_id
            LEFT JOIN sys.key_constraints pk ON c.object_id = pk.object_id AND pk.type = 'PK'
            LEFT JOIN sys.key_constraints uq ON c.object_id = uq.object_id AND uq.type = 'UQ'
            LEFT JOIN sys.check_constraints ck ON c.object_id = ck.object_id
            WHERE c.parent_object_id = OBJECT_ID(QUOTENAME(@schema) + '.' + QUOTENAME(@table))
            AND c.type IN ('PK', 'F', 'UQ', 'C')
        `);
    }

    const targetConstraints = new Map<string, string>(
        targetConstrsResult.recordset.map((r: { constraintName: string; definition: string }) => [r.constraintName, r.definition])
    );

    // Compare constraints
    for (const [constName, sourceDef] of sourceConstraints) {
        const targetDef = targetConstraints.get(constName);
        if (!targetDef) {
            constraintChanges.push({
                constraintName: constName,
                changeType: 'removed',
                definition: sourceDef,
            });
        } else if (sourceDef !== targetDef) {
            constraintChanges.push({
                constraintName: constName,
                changeType: 'modified',
                definition: targetDef,
            });
        }
    }

    for (const [constName, targetDef] of targetConstraints) {
        if (!sourceConstraints.has(constName)) {
            constraintChanges.push({
                constraintName: constName,
                changeType: 'added',
                definition: targetDef,
            });
        }
    }

    return constraintChanges;
}

async function compareViews(
    pool: any,
    sourceSchema: string,
    targetSchema: string,
    targetDatabase?: string
): Promise<ViewChange[]> {
    const viewChanges: ViewChange[] = [];

    const sourceViewsResult = await pool
        .request()
        .input('schema', sourceSchema)
        .query(`
        SELECT v.name AS viewName, m.definition
        FROM sys.views v
        INNER JOIN sys.sql_modules m ON v.object_id = m.object_id
        INNER JOIN sys.schemas s ON v.schema_id = s.schema_id
        WHERE s.name = @schema
        ORDER BY v.name
    `);

    const sourceViews = new Map<string, string>(
        (sourceViewsResult as { recordset: Array<{ viewName: string; definition: string }> }).recordset.map((r: { viewName: string; definition: string }) => [r.viewName, r.definition])
    );

    let targetViewsResult: { recordset: Array<{ viewName: string; definition: string }> };
    if (targetDatabase) {
        targetViewsResult = await pool
            .request()
            .input('targetDb', targetDatabase)
            .input('targetSchema', targetSchema)
            .query(`
            SELECT v.name AS viewName, m.definition
            FROM ${quoteIdentifier(targetDatabase)}.sys.views v
            INNER JOIN ${quoteIdentifier(targetDatabase)}.sys.sql_modules m ON v.object_id = m.object_id
            INNER JOIN ${quoteIdentifier(targetDatabase)}.sys.schemas s ON v.schema_id = s.schema_id
            WHERE s.name = @targetSchema
            ORDER BY v.name
        `);
    } else {
        targetViewsResult = await pool
            .request()
            .input('schema', targetSchema)
            .query(`
            SELECT v.name AS viewName, m.definition
            FROM sys.views v
            INNER JOIN sys.sql_modules m ON v.object_id = m.object_id
            INNER JOIN sys.schemas s ON v.schema_id = s.schema_id
            WHERE s.name = @schema
            ORDER BY v.name
        `);
    }

    const targetViews = new Map<string, string>(
        targetViewsResult.recordset.map((r: { viewName: string; definition: string }) => [r.viewName, r.definition])
    );

    // Compare views
    for (const [viewName, sourceDef] of sourceViews) {
        const targetDef = targetViews.get(viewName);
        if (!targetDef) {
            viewChanges.push({
                viewName,
                changeType: 'removed',
                oldDefinition: sourceDef,
            });
        } else if (sourceDef !== targetDef) {
            viewChanges.push({
                viewName,
                changeType: 'modified',
                oldDefinition: sourceDef,
                newDefinition: targetDef,
            });
        }
    }

    for (const [viewName, targetDef] of targetViews) {
        if (!sourceViews.has(viewName)) {
            viewChanges.push({
                viewName,
                changeType: 'added',
                newDefinition: targetDef,
            });
        }
    }

    return viewChanges;
}

async function compareProcedures(
    pool: any,
    sourceSchema: string,
    targetSchema: string,
    targetDatabase?: string
): Promise<ProcedureChange[]> {
    const procedureChanges: ProcedureChange[] = [];

    const sourceProcsResult = await pool
        .request()
        .input('schema', sourceSchema)
        .query(`
        SELECT p.name AS procedureName, m.definition
        FROM sys.procedures p
        INNER JOIN sys.sql_modules m ON p.object_id = m.object_id
        INNER JOIN sys.schemas s ON p.schema_id = s.schema_id
        WHERE s.name = @schema
        AND p.type IN ('P', 'FN', 'TF')
        AND p.name NOT LIKE 'sp_%'
        ORDER BY p.name
    `);

    const sourceProcs = new Map<string, string>(
        (sourceProcsResult as { recordset: Array<{ procedureName: string; definition: string }> }).recordset.map((r: { procedureName: string; definition: string }) => [r.procedureName, r.definition])
    );

    let targetProcsResult: { recordset: Array<{ procedureName: string; definition: string }> };
    if (targetDatabase) {
        targetProcsResult = await pool
            .request()
            .input('targetDb', targetDatabase)
            .input('targetSchema', targetSchema)
            .query(`
            SELECT p.name AS procedureName, m.definition
            FROM ${quoteIdentifier(targetDatabase)}.sys.procedures p
            INNER JOIN ${quoteIdentifier(targetDatabase)}.sys.sql_modules m ON p.object_id = m.object_id
            INNER JOIN ${quoteIdentifier(targetDatabase)}.sys.schemas s ON p.schema_id = s.schema_id
            WHERE s.name = @targetSchema
            AND p.type IN ('P', 'FN', 'TF')
            AND p.name NOT LIKE 'sp_%'
            ORDER BY p.name
        `);
    } else {
        targetProcsResult = await pool
            .request()
            .input('schema', targetSchema)
            .query(`
            SELECT p.name AS procedureName, m.definition
            FROM sys.procedures p
            INNER JOIN sys.sql_modules m ON p.object_id = m.object_id
            INNER JOIN sys.schemas s ON p.schema_id = s.schema_id
            WHERE s.name = @schema
            AND p.type IN ('P', 'FN', 'TF')
            AND p.name NOT LIKE 'sp_%'
            ORDER BY p.name
        `);
    }

    const targetProcs = new Map<string, string>(
        targetProcsResult.recordset.map((r: { procedureName: string; definition: string }) => [r.procedureName, r.definition])
    );

    // Compare procedures
    for (const [procName, sourceDef] of sourceProcs) {
        const targetDef = targetProcs.get(procName);
        if (!targetDef) {
            procedureChanges.push({
                procedureName: procName,
                changeType: 'removed',
                oldDefinition: sourceDef,
            });
        } else if (sourceDef !== targetDef) {
            procedureChanges.push({
                procedureName: procName,
                changeType: 'modified',
                oldDefinition: sourceDef,
                newDefinition: targetDef,
            });
        }
    }

    for (const [procName, targetDef] of targetProcs) {
        if (!sourceProcs.has(procName)) {
            procedureChanges.push({
                procedureName: procName,
                changeType: 'added',
                newDefinition: targetDef,
            });
        }
    }

    return procedureChanges;
}