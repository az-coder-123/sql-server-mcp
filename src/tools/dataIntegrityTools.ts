import { getPool } from '../config/database';
import { DataIntegrityReport, DuplicateIssue, ForeignKeyViolation, NullViolation, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { quoteIdentifier } from '../utils/sqlQuote';
import { quoteTableName } from './columnTools';

type Pool = Awaited<ReturnType<typeof getPool>>;

interface ColumnInfo {
    Name: string;
    TypeName: string;
    IsNullable: boolean;
    IsIdentity: boolean;
    IsComputed: boolean;
}

interface ForeignKeyColumn {
    ConstraintName: string;
    ParentColumn: string;
    ReferencedSchema: string;
    ReferencedTable: string;
    ReferencedColumn: string;
}

/** Types that GROUP BY cannot compare, or that are unique by construction. */
const NOT_GROUPABLE = new Set(['text', 'ntext', 'image', 'xml', 'geography', 'geometry', 'timestamp']);

/**
 * Orphan rows can exist only when a foreign key is disabled or was added WITH NOCHECK;
 * the engine guarantees none for trusted keys, so only those keys are scanned.
 */
async function findForeignKeyViolations(pool: Pool, table: string): Promise<ForeignKeyViolation[]> {
    const fkResult = await pool.request().input('objectName', table).query<ForeignKeyColumn>(`
        SELECT
            fk.name AS ConstraintName,
            pc.name AS ParentColumn,
            OBJECT_SCHEMA_NAME(fk.referenced_object_id) AS ReferencedSchema,
            OBJECT_NAME(fk.referenced_object_id) AS ReferencedTable,
            rc.name AS ReferencedColumn
        FROM sys.foreign_keys fk
        INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
        INNER JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
        INNER JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
        WHERE fk.parent_object_id = OBJECT_ID(@objectName)
            AND (fk.is_disabled = 1 OR fk.is_not_trusted = 1)
        ORDER BY fk.name, fkc.constraint_column_id
    `);

    const byConstraint = new Map<string, ForeignKeyColumn[]>();
    for (const row of fkResult.recordset) {
        byConstraint.set(row.ConstraintName, [...(byConstraint.get(row.ConstraintName) ?? []), row]);
    }

    const violations: ForeignKeyViolation[] = [];
    for (const [constraintName, columns] of byConstraint) {
        const parent = columns.map((c) => `c.${quoteIdentifier(c.ParentColumn)}`);
        const referenced = quoteTableName(columns[0].ReferencedSchema, columns[0].ReferencedTable);
        const orphanFilter = `
            FROM ${table} c
            WHERE ${parent.map((p) => `${p} IS NOT NULL`).join(' AND ')}
                AND NOT EXISTS (
                    SELECT 1 FROM ${referenced} r
                    WHERE ${columns.map((col, i) => `r.${quoteIdentifier(col.ReferencedColumn)} = ${parent[i]}`).join(' AND ')}
                )`;
        const countResult = await pool.request().query<{ OrphanCount: number }>(`SELECT COUNT_BIG(*) AS OrphanCount ${orphanFilter}`);
        const orphanCount = Number(countResult.recordset[0]?.OrphanCount ?? 0);
        if (orphanCount === 0) {
            continue;
        }
        const display = parent.map((p) => `CAST(${p} AS NVARCHAR(200))`).join(` + N', ' + `);
        const sampleResult = await pool.request().query<{ Value: string }>(`SELECT DISTINCT TOP (5) ${display} AS Value ${orphanFilter}`);
        violations.push({
            constraintName,
            column: columns.map((c) => c.ParentColumn).join(', '),
            referencedTable: `${columns[0].ReferencedSchema}.${columns[0].ReferencedTable}`,
            referencedColumn: columns.map((c) => c.ReferencedColumn).join(', '),
            orphanCount,
            sampleValues: sampleResult.recordset.map((r) => r.Value),
        });
    }
    return violations;
}

/** Rows that are identical in every comparable, non-identity, non-computed column. */
async function findDuplicateRows(pool: Pool, table: string, columns: ColumnInfo[]): Promise<DuplicateIssue[]> {
    const names = columns
        .filter((c) => !c.IsIdentity && !c.IsComputed && !NOT_GROUPABLE.has(c.TypeName.toLowerCase()))
        .map((c) => c.Name);
    if (names.length === 0) {
        return [];
    }
    const list = names.map(quoteIdentifier).join(', ');
    const totals = await pool.request().query<{ ExtraRows: number }>(`
        SELECT ISNULL(SUM(Copies - 1), 0) AS ExtraRows
        FROM (SELECT COUNT_BIG(*) AS Copies FROM ${table} GROUP BY ${list} HAVING COUNT_BIG(*) > 1) d
    `);
    const extraRows = Number(totals.recordset[0]?.ExtraRows ?? 0);
    if (extraRows === 0) {
        return [];
    }
    const samples = await pool.request().query(`
        SELECT TOP (3) ${list}, COUNT_BIG(*) AS [_copies]
        FROM ${table}
        GROUP BY ${list}
        HAVING COUNT_BIG(*) > 1
        ORDER BY COUNT_BIG(*) DESC
    `);
    return [{ columns: names, duplicateCount: extraRows, sampleRows: samples.recordset as Record<string, unknown>[] }];
}

/**
 * NULL counts in nullable columns. NOT NULL columns are enforced by the engine and
 * cannot hold NULLs, so they are not scanned.
 */
async function findNullColumns(pool: Pool, table: string, columns: ColumnInfo[]): Promise<NullViolation[]> {
    const nullable = columns.filter((c) => c.IsNullable);
    if (nullable.length === 0) {
        return [];
    }
    const sums = nullable.map((c, i) => `SUM(CASE WHEN ${quoteIdentifier(c.Name)} IS NULL THEN 1 ELSE 0 END) AS [n${i}]`);
    const result = await pool.request().query<Record<string, number | null>>(`SELECT ${sums.join(', ')} FROM ${table}`);
    const row = result.recordset[0] ?? {};
    return nullable
        .map((c, i) => ({ columnName: c.Name, constraintType: 'NULLABLE', actualNullCount: Number(row[`n${i}`] ?? 0) }))
        .filter((v) => v.actualNullCount > 0);
}

async function readColumns(pool: Pool, objectName: string): Promise<ColumnInfo[]> {
    const result = await pool.request().input('objectName', objectName).query<ColumnInfo>(`
        SELECT c.name AS Name, TYPE_NAME(c.user_type_id) AS TypeName,
               c.is_nullable AS IsNullable, c.is_identity AS IsIdentity, c.is_computed AS IsComputed
        FROM sys.columns c
        WHERE c.object_id = OBJECT_ID(@objectName, 'U')
        ORDER BY c.column_id
    `);
    return result.recordset;
}

/**
 * Validate data integrity for a table: orphans under untrusted or disabled foreign keys,
 * fully duplicated rows, and NULLs in nullable columns.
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
        const table = quoteTableName(schemaName, tableName);
        const columns = await readColumns(pool, table);

        if (columns.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'TABLE_NOT_FOUND',
                    message: `Table "${schemaName}.${tableName}" not found.`,
                    suggestion: 'Use the "list_tables" tool to see available tables.',
                },
            };
        }

        const foreignKeyViolations = checkFK ? await findForeignKeyViolations(pool, table) : [];
        const duplicateRecords = checkDuplicates ? await findDuplicateRows(pool, table, columns) : [];
        const nullViolations = checkNulls ? await findNullColumns(pool, table, columns) : [];

        const recommendations: string[] = [];
        if (foreignKeyViolations.length > 0) {
            recommendations.push(
                `Found orphan rows under ${foreignKeyViolations.length} untrusted or disabled foreign key(s). Fix the rows, then re-enable with ALTER TABLE ... WITH CHECK CHECK CONSTRAINT.`
            );
        }
        if (duplicateRecords.length > 0) {
            recommendations.push(
                `Found ${duplicateRecords[0].duplicateCount} fully duplicated row(s). Consider a primary key or unique constraint.`
            );
        }
        if (nullViolations.length > 0) {
            recommendations.push(
                `${nullViolations.length} nullable column(s) contain NULLs. Review whether they should be NOT NULL.`
            );
        }
        if (recommendations.length === 0) {
            recommendations.push('No data integrity issues detected.');
        }

        const issues = foreignKeyViolations.length + duplicateRecords.length + nullViolations.length;
        const report: DataIntegrityReport = {
            schema: schemaName,
            tableName,
            integrityScore: Math.max(0, 100 - issues * 5),
            foreignKeyViolations,
            duplicateRecords,
            nullViolations,
            recommendations,
        };
        return { success: true, data: report };
    } catch (err) {
        return mapSqlError(err);
    }
}
