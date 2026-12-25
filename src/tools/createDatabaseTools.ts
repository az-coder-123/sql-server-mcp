import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { isValidCollationName, quoteIdentifier, quoteNString, toSqlInt } from '../utils/sqlQuote';
import { toolError } from '../utils/toolResult';

const PATHS_SQL = `
    SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(4000)) AS dataPath,
           CAST(SERVERPROPERTY('InstanceDefaultLogPath') AS NVARCHAR(4000)) AS logPath`;

const NEW_DB_INFO_SQL = `
    SELECT
        name AS databaseName,
        database_id AS databaseId,
        create_date AS createdAt,
        collation_name AS collation,
        state_desc AS state
    FROM sys.databases
    WHERE name = @dbName`;

interface FileSizes {
    initialSizeMB?: number;
    maxSizeMB?: number;
    fileGrowthMB?: number;
}

/**
 * ON PRIMARY / LOG ON clauses with files in the instance default folders. The log
 * file gets a quarter of each data file size, with floors of 8 MB, 512 MB and 64 MB.
 */
export function fileClauses(databaseName: string, dataPath: string, logPath: string, sizes: FileSizes): string {
    const initialSize = sizes.initialSizeMB !== undefined ? toSqlInt(sizes.initialSizeMB, 8, 1, 16_777_216) : undefined;
    const maxSize = sizes.maxSizeMB !== undefined ? toSqlInt(sizes.maxSizeMB, 0, 1, 16_777_216) : undefined;
    const fileGrowth = sizes.fileGrowthMB !== undefined ? toSqlInt(sizes.fileGrowthMB, 256, 1, 1_048_576) : undefined;

    const dataOptions = [
        ...(initialSize ? [`SIZE = ${initialSize}MB`] : []),
        `MAXSIZE = ${maxSize ? maxSize + 'MB' : 'UNLIMITED'}`,
        `FILEGROWTH = ${fileGrowth ? fileGrowth + 'MB' : '256MB'}`,
    ];
    const logSize = initialSize ? Math.round(Math.max(initialSize / 4, 8)) : 8;
    const logMaxSize = maxSize ? Math.round(Math.max(maxSize / 4, 512)) + 'MB' : 'UNLIMITED';
    const logGrowth = fileGrowth ? Math.round(Math.max(fileGrowth / 4, 64)) : 64;

    return (
        ` ON PRIMARY (NAME = ${quoteNString(databaseName)}, FILENAME = ${quoteNString(`${dataPath}${databaseName}.mdf`)}, ${dataOptions.join(', ')})` +
        ` LOG ON (NAME = ${quoteNString(`${databaseName}_log`)}, FILENAME = ${quoteNString(`${logPath}${databaseName}_log.ldf`)}, ` +
        `SIZE = ${logSize}MB, MAXSIZE = ${logMaxSize}, FILEGROWTH = ${logGrowth}MB)`
    );
}

/**
 * Create a new database with specified options
 */
export async function createDatabase(
    databaseName: string,
    collation?: string,
    initialSizeMB?: number,
    maxSizeMB?: number,
    fileGrowthMB?: number
): Promise<ToolResult> {
    try {
        const pool = await getPool();
        const existing = await pool.request().input('dbName', databaseName).query('SELECT name FROM sys.databases WHERE name = @dbName');
        if (existing.recordset.length > 0) {
            return toolError('DATABASE_EXISTS', `Database '${databaseName}' already exists.`, 'Choose a different database name or use the existing database.');
        }
        if (collation && !isValidCollationName(collation)) {
            return toolError('INVALID_COLLATION', `Invalid collation name: '${collation}'.`, 'Use a name from sys.fn_helpcollations(), e.g. SQL_Latin1_General_CP1_CI_AS.');
        }

        // File placement follows the instance defaults, so this works on Windows and Linux.
        // Both properties exist since SQL Server 2012; if unavailable, the server picks files and sizes.
        const paths = (await pool.request().query(PATHS_SQL)).recordset[0];
        const files = paths?.dataPath && paths?.logPath
            ? fileClauses(databaseName, paths.dataPath, paths.logPath, { initialSizeMB, maxSizeMB, fileGrowthMB })
            : '';
        // COLLATE must come after LOG ON; the name was validated above.
        await pool.request().query(`CREATE DATABASE ${quoteIdentifier(databaseName)}${files}${collation ? ` COLLATE ${collation}` : ''}`);

        const info = (await pool.request().input('dbName', databaseName).query(NEW_DB_INFO_SQL)).recordset[0];
        return {
            success: true,
            data: {
                databaseName: info.databaseName,
                databaseId: info.databaseId,
                createdAt: info.createdAt,
                collation: info.collation,
                state: info.state,
                message: `Database '${databaseName}' created successfully.`,
            },
        };
    } catch (err) {
        return mapSqlError(err, `CREATE DATABASE [${databaseName}]`);
    }
}
