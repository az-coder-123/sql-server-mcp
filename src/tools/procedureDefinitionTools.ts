import { getPool } from '../config/database';
import { ProcedureDefinition, ProcedureParameter, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { objectIdSql } from '../utils/sqlQuote';
import { toolError } from '../utils/toolResult';

const PROCEDURE = objectIdSql('procedure');

const DEFINITION_SQL = `
    SELECT OBJECT_DEFINITION(object_id) AS Definition, type_desc AS Type
    FROM sys.objects
    WHERE object_id = ${PROCEDURE}
        AND type IN ('P', 'FN', 'IF', 'TF', 'FS', 'FT')`;

const PARAMETERS_SQL = `
    SELECT
        p.name AS ParameterName,
        TYPE_NAME(p.user_type_id) AS DataType,
        p.max_length AS MaxLength,
        p.is_output AS IsOutput,
        p.has_default_value AS HasDefaultValue
    FROM sys.parameters p
    WHERE p.object_id = ${PROCEDURE}
    ORDER BY p.parameter_id`;

export interface ParameterRow {
    ParameterName: string;
    DataType: string;
    MaxLength: number | null;
    IsOutput: boolean;
    HasDefaultValue: boolean;
}

export function toParameter(row: ParameterRow): ProcedureParameter {
    const unbounded = row.MaxLength === null || row.MaxLength === -1 || row.MaxLength > 8000;
    return {
        name: row.ParameterName,
        dataType: row.DataType,
        maxLength: unbounded ? null : row.MaxLength,
        isOutput: Boolean(row.IsOutput),
        hasDefaultValue: Boolean(row.HasDefaultValue),
    };
}

/**
 * Get the full definition of a stored procedure or function, with its parameters.
 * @param procedureName Name of the stored procedure or function
 * @param schema Schema name (default: dbo)
 */
export async function getProcedureDefinition(procedureName: string, schema?: string): Promise<ToolResult> {
    try {
        const schemaName = schema || 'dbo';
        const pool = await getPool();
        const request = () => pool.request().input('schema', schemaName).input('procedure', procedureName);

        const definition = (await request().query<{ Definition: string; Type: string }>(DEFINITION_SQL)).recordset[0];
        if (!definition) {
            return toolError(
                'PROCEDURE_NOT_FOUND',
                `Stored procedure/function "${schemaName}.${procedureName}" not found.`,
                'Use the "list_stored_procedures" tool to see available procedures.'
            );
        }

        const params = await request().query<ParameterRow>(PARAMETERS_SQL);
        const data: ProcedureDefinition = {
            schema: schemaName,
            name: procedureName,
            type: definition.Type,
            definition: definition.Definition,
            parameters: params.recordset.map(toParameter),
        };
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}
