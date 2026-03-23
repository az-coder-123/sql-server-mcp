import { getPool } from '../config/database';
import { ProcedureParameter, StoredProcedure, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * List all stored procedures and functions in the database
 * @param schema Optional schema name to filter (default: all schemas)
 */
export async function listStoredProcedures(
    schema?: string
): Promise<ToolResult> {
    try {
        const pool = await getPool();

        const query = schema
            ? `
            SELECT
                SCHEMA_NAME(o.schema_id) AS SchemaName,
                o.name AS ProcedureName,
                o.type_desc AS Type,
                o.create_date AS CreateDate,
                o.modify_date AS ModifyDate
            FROM sys.objects o
            WHERE o.type IN ('P', 'FN', 'IF', 'TF', 'FS', 'FT')
                AND SCHEMA_NAME(o.schema_id) = @schema
            ORDER BY SchemaName, ProcedureName
        `
            : `
            SELECT
                SCHEMA_NAME(o.schema_id) AS SchemaName,
                o.name AS ProcedureName,
                o.type_desc AS Type,
                o.create_date AS CreateDate,
                o.modify_date AS ModifyDate
            FROM sys.objects o
            WHERE o.type IN ('P', 'FN', 'IF', 'TF', 'FS', 'FT')
                AND SCHEMA_NAME(o.schema_id) NOT IN ('sys', 'INFORMATION_SCHEMA')
            ORDER BY SchemaName, ProcedureName
        `;

        const result = schema
            ? await pool.request().input('schema', schema).query<{
                  SchemaName: string;
                  ProcedureName: string;
                  Type: string;
                  CreateDate: Date;
                  ModifyDate: Date;
              }>(query)
            : await pool.request().query<{
                  SchemaName: string;
                  ProcedureName: string;
                  Type: string;
                  CreateDate: Date;
                  ModifyDate: Date;
              }>(query);

        const storedProcedures: StoredProcedure[] = [];

        for (const row of result.recordset) {
            const procedureName = row.ProcedureName;
            const schemaName = row.SchemaName;

            // Get parameters for this procedure
            const paramsResult = await pool
                .request()
                .input('schema', schemaName)
                .input('procedure', procedureName)
                .query<{
                    ParameterName: string;
                    DataType: string;
                    MaxLength: number | null;
                    IsOutput: boolean;
                    HasDefaultValue: boolean;
                }>(`
                SELECT
                    p.name AS ParameterName,
                    TYPE_NAME(p.user_type_id) AS DataType,
                    p.max_length AS MaxLength,
                    p.is_output AS IsOutput,
                    p.has_default_value AS HasDefaultValue
                FROM sys.parameters p
                WHERE p.object_id = OBJECT_ID(@schema + '.' + @procedure)
                ORDER BY p.parameter_id
            `);

            const parameters: ProcedureParameter[] = paramsResult.recordset.map(
                (param) => ({
                    name: param.ParameterName,
                    dataType: param.DataType,
                    maxLength:
                        param.MaxLength === -1 ||
                        param.MaxLength === null ||
                        param.MaxLength > 8000
                            ? null
                            : param.MaxLength,
                    isOutput: param.IsOutput,
                    hasDefaultValue: param.HasDefaultValue,
                })
            );

            storedProcedures.push({
                schema: schemaName,
                name: procedureName,
                type: row.Type,
                createdAt: row.CreateDate,
                lastModified: row.ModifyDate,
                parameters: parameters,
            });
        }

        return { success: true, data: storedProcedures };
    } catch (err) {
        return mapSqlError(err);
    }
}