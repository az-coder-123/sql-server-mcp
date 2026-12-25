import { getPool } from '../config/database';
import {
    DataIntegrityReport,
    DuplicateIssue,
    ForeignKeyViolation,
    NullViolation,
    ToolResult,
} from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * Validate data integrity for a table
 * @param tableName Name of the table
 * @param schema Schema name (default: dbo)
 * @param checkFK Check foreign key violations (default: true)
 * @param checkDuplicates Check duplicate records (default: true)
 * @param checkNulls Check null violations (default: true)
 */
export async function validateDataIntegrity(
    tableName: string,
    schema?: string,
    checkFK: boolean = true,
    checkDuplicates: boolean = true,
    checkNulls: boolean = true
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        // Verify table exists
        const verifyResult = await pool
            .request()
            .input('schema', schemaName)
            .input('table', tableName)
            .query<{ Exists: number }>(`
            SELECT 1 AS [Exists]
            FROM sys.tables t
            INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
            WHERE s.name = @schema AND t.name = @table
        `);

        if (verifyResult.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'TABLE_NOT_FOUND',
                    message: `Table "${schemaName}.${tableName}" not found.`,
                    suggestion: 'Use the "list_tables" tool to see available tables.',
                },
            };
        }

        const foreignKeyViolations: ForeignKeyViolation[] = [];
        const duplicateRecords: DuplicateIssue[] = [];
        const nullViolations: NullViolation[] = [];
        const recommendations: string[] = [];

        // Check foreign key violations
        if (checkFK) {
            const fkResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .query<{
                    ConstraintName: string;
                    ColumnName: string;
                    ReferencedTable: string;
                    ReferencedColumn: string;
                    OrphanCount: number;
                }>(`
                SELECT
                    fk.name AS ConstraintName,
                    c.name AS ColumnName,
                    OBJECT_NAME(fk.referenced_object_id) AS ReferencedTable,
                    COL_NAME(fc.referenced_object_id, fc.referenced_column_id) AS ReferencedColumn,
                    COUNT(*) AS OrphanCount
                FROM sys.foreign_keys fk
                INNER JOIN sys.foreign_key_columns fc ON fk.object_id = fc.constraint_object_id
                INNER JOIN sys.columns c ON fc.parent_object_id = c.object_id AND fc.parent_column_id = c.column_id
                INNER JOIN sys.tables t ON fk.parent_object_id = t.object_id
                INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
                WHERE s.name = @schema AND t.name = @table
                    AND NOT EXISTS (
                        SELECT 1
                        FROM sys.tables rt
                        INNER JOIN sys.columns rc ON rt.object_id = rc.object_id
                        WHERE rt.object_id = fk.referenced_object_id
                            AND rc.column_id = fc.referenced_column_id
                    )
                GROUP BY fk.name, c.name, fk.referenced_object_id
                HAVING COUNT(*) > 0
            `);

            for (const row of fkResult.recordset) {
                // Get sample orphan values
                const sampleResult = await pool
                    .request()
                    .input('schema', schemaName)
                    .input('table', tableName)
                    .input('column', row.ColumnName)
                    .input('limit', 5)
                    .query<{ Value: string }>(`
                    SELECT TOP (@limit) CAST([@column] AS VARCHAR(MAX)) AS Value
                    FROM [@schema].[@table]
                    WHERE [@column] IS NOT NULL
                    GROUP BY [@column]
                    HAVING COUNT(*) > 1
                `);

                foreignKeyViolations.push({
                    constraintName: row.ConstraintName,
                    column: row.ColumnName,
                    referencedTable: row.ReferencedTable,
                    referencedColumn: row.ReferencedColumn,
                    orphanCount: row.OrphanCount,
                    sampleValues: sampleResult.recordset.map((r) => r.Value),
                });
            }

            if (foreignKeyViolations.length > 0) {
                recommendations.push(
                    `Found ${foreignKeyViolations.length} foreign key violations. Consider creating missing referenced tables or updating constraint definitions.`
                );
            }
        }

        // Check duplicate records
        if (checkDuplicates) {
            const dupResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .query<{
                    Columns: string;
                    DuplicateCount: number;
                }>(`
                WITH Duplicates AS (
                    SELECT 
                        STRING_AGG(c.name, ', ') AS Columns,
                        COUNT(*) AS DuplicateCount
                    FROM [@schema].[@table] t
                    CROSS APPLY (
                        SELECT name FROM sys.columns 
                        WHERE object_id = OBJECT_ID('[@schema].[@table]')
                        AND is_identity = 0
                    ) c
                    GROUP BY STRING_AGG(c.name, ', ')
                    HAVING COUNT(*) > 1
                )
                SELECT TOP 10 Columns, DuplicateCount
                FROM Duplicates
                ORDER BY DuplicateCount DESC
            `);

            for (const row of dupResult.recordset) {
                // Get sample duplicate rows
                const sampleResult = await pool
                    .request()
                    .input('schema', schemaName)
                    .input('table', tableName)
                    .input('columns', row.Columns)
                    .input('limit', 3)
                    .query(`
                    SELECT TOP (@limit) *
                    FROM [@schema].[@table]
                    WHERE EXISTS (
                        SELECT 1
                        FROM [@schema].[@table] t2
                        WHERE [@columns] IN (
                            SELECT [@columns]
                            FROM [@schema].[@table]
                            GROUP BY [@columns]
                            HAVING COUNT(*) > 1
                        )
                    )
                `);

                duplicateRecords.push({
                    columns: row.Columns.split(', '),
                    duplicateCount: row.DuplicateCount,
                    sampleRows: sampleResult.recordset as Record<string, unknown>[],
                });
            }

            if (duplicateRecords.length > 0) {
                recommendations.push(
                    `Found duplicate records in ${duplicateRecords.length} column sets. Consider adding unique constraints or deduplication logic.`
                );
            }
        }

        // Check null violations for NOT NULL columns
        if (checkNulls) {
            const nullResult = await pool
                .request()
                .input('schema', schemaName)
                .input('table', tableName)
                .query<{
                    ColumnName: string;
                    ConstraintType: string;
                    NullCount: number;
                }>(`
                SELECT
                    c.name AS ColumnName,
                    CASE 
                        WHEN pk.column_id IS NOT NULL THEN 'PRIMARY KEY'
                        ELSE 'NOT NULL'
                    END AS ConstraintType,
                    ISNULL(SUM(CASE WHEN t.[@column] IS NULL THEN 1 ELSE 0 END), 0) AS NullCount
                FROM sys.columns c
                LEFT JOIN sys.index_columns pk ON c.object_id = pk.object_id AND c.column_id = pk.column_id AND pk.is_primary_key = 1
                CROSS JOIN (
                    SELECT TOP 1 * FROM [@schema].[@table]
                ) t
                WHERE c.object_id = OBJECT_ID('[@schema].[@table]')
                    AND (c.is_nullable = 0 OR pk.column_id IS NOT NULL)
                GROUP BY c.name, pk.column_id
                HAVING SUM(CASE WHEN t.[@column] IS NULL THEN 1 ELSE 0 END) > 0
            `);

            for (const row of nullResult.recordset) {
                nullViolations.push({
                    columnName: row.ColumnName,
                    constraintType: row.ConstraintType,
                    actualNullCount: row.NullCount,
                });
            }

            if (nullViolations.length > 0) {
                recommendations.push(
                    `Found ${nullViolations.length} null violations for NOT NULL/PK columns. Review data integrity.`
                );
            }
        }

        // Calculate integrity score (0-100)
        const issues =
            foreignKeyViolations.length +
            duplicateRecords.length +
            nullViolations.length;
        const integrityScore = Math.max(0, 100 - issues * 5);

        if (recommendations.length === 0) {
            recommendations.push('No data integrity issues detected.');
        }

        const report: DataIntegrityReport = {
            schema: schemaName,
            tableName: tableName,
            integrityScore,
            foreignKeyViolations: foreignKeyViolations.map((fk) => ({
                ...fk,
                constraintName: fk.constraintName,
            })),
            duplicateRecords,
            nullViolations,
            recommendations,
        };

        return { success: true, data: report };
    } catch (err) {
        return mapSqlError(err);
    }
}