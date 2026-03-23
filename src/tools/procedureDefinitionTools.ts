import { getPool } from '../config/database';
import { ProcedureDefinition, ProcedureParameter, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';

/**
 * Get the full definition of a stored procedure or function
 * @param procedureName Name of the stored procedure or function
 * @param schema Schema name (default: dbo)
 */
export async function getProcedureDefinition(
    procedureName: string,
    schema?: string
): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();

        // Get procedure definition
        const defResult = await pool
            .request()
            .input('schema', schemaName)
            .input('procedure', procedureName)
            .query<{
                Definition: string;
                Type: string;
            }>(`
            SELECT
                OBJECT_DEFINITION(OBJECT_ID(@schema + '.' + @procedure)) AS Definition,
                type_desc AS Type
            FROM sys.objects
            WHERE name = @procedure
                AND schema_id = SCHEMA_ID(@schema)
                AND type IN ('P', 'FN', 'IF', 'TF', 'FS', 'FT')
        `);

        if (defResult.recordset.length === 0) {
            return {
                success: false,
                error: {
                    errorCode: 'PROCEDURE_NOT_FOUND',
                    message: `Stored procedure/function "${schemaName}.${procedureName}" not found.`,
                    suggestion: 'Use the "list_stored_procedures" tool to see available procedures.',
                },
            };
        }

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

        const parameters: ProcedureParameter[] = paramsResult.recordset.map((param) => ({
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
        }));

        const data: ProcedureDefinition = {
            schema: schemaName,
            name: procedureName,
            type: defResult.recordset[0].Type,
            definition: defResult.recordset[0].Definition,
            parameters: parameters,
        };

        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}