import { getPool } from '../config/database';
import { ProcedureParameter, StoredProcedure, ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { ParameterRow, toParameter } from './procedureDefinitionTools';

const MODULE_FILTER = (bySchema: boolean) => `o.type IN ('P', 'FN', 'IF', 'TF', 'FS', 'FT')
        AND ${bySchema ? 'SCHEMA_NAME(o.schema_id) = @schema' : "SCHEMA_NAME(o.schema_id) NOT IN ('sys', 'INFORMATION_SCHEMA')"}`;

const proceduresSql = (bySchema: boolean) => `
    SELECT
        o.object_id AS ObjectId,
        SCHEMA_NAME(o.schema_id) AS SchemaName,
        o.name AS ProcedureName,
        o.type_desc AS Type,
        o.create_date AS CreateDate,
        o.modify_date AS ModifyDate
    FROM sys.objects o
    WHERE ${MODULE_FILTER(bySchema)}
    ORDER BY SchemaName, ProcedureName`;

/** Parameters of every listed module in one query (parameter_id 0 is a function's return value). */
const parametersSql = (bySchema: boolean) => `
    SELECT
        p.object_id AS ObjectId,
        p.name AS ParameterName,
        TYPE_NAME(p.user_type_id) AS DataType,
        p.max_length AS MaxLength,
        p.is_output AS IsOutput,
        p.has_default_value AS HasDefaultValue
    FROM sys.parameters p
    INNER JOIN sys.objects o ON p.object_id = o.object_id
    WHERE ${MODULE_FILTER(bySchema)}
        AND p.parameter_id > 0
    ORDER BY p.object_id, p.parameter_id`;

interface ProcedureRow {
    ObjectId: number;
    SchemaName: string;
    ProcedureName: string;
    Type: string;
    CreateDate: Date;
    ModifyDate: Date;
}

/**
 * List all stored procedures and functions in the database
 * @param schema Optional schema name to filter (default: all schemas)
 */
export async function listStoredProcedures(schema?: string): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const run = <T>(sql: string) => (schema ? pool.request().input('schema', schema) : pool.request()).query<T>(sql);
        const procedures = await run<ProcedureRow>(proceduresSql(Boolean(schema)));
        const parameters = await run<ParameterRow & { ObjectId: number }>(parametersSql(Boolean(schema)));

        const byObject = new Map<number, ProcedureParameter[]>();
        for (const row of parameters.recordset) {
            byObject.set(row.ObjectId, [...(byObject.get(row.ObjectId) ?? []), toParameter(row)]);
        }
        const data: StoredProcedure[] = procedures.recordset.map((row) => ({
            schema: row.SchemaName,
            name: row.ProcedureName,
            type: row.Type,
            createdAt: row.CreateDate,
            lastModified: row.ModifyDate,
            parameters: byObject.get(row.ObjectId) ?? [],
        }));
        return { success: true, data };
    } catch (err) {
        return mapSqlError(err);
    }
}
