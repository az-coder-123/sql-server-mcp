import { getPool } from '../config/database';
import { ToolResult } from '../types';
import { mapSqlError } from '../utils/errorMapper';
import { isValidCollationName, quoteIdentifier, quoteNString, toSqlInt } from '../utils/sqlQuote';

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

        // Check if database already exists
        const dbCheck = await pool
            .request()
            .input('dbName', databaseName)
            .query('SELECT name FROM sys.databases WHERE name = @dbName');

        if (dbCheck.recordset.length > 0) {
            return {
                success: false,
                error: {
                    errorCode: 'DATABASE_EXISTS',
                    message: `Database '${databaseName}' already exists.`,
                    suggestion: 'Choose a different database name or use the existing database.',
                },
            };
        }

        if (collation && !isValidCollationName(collation)) {
            return {
                success: false,
                error: {
                    errorCode: 'INVALID_COLLATION',
                    message: `Invalid collation name: '${collation}'.`,
                    suggestion: 'Use a name from sys.fn_helpcollations(), e.g. SQL_Latin1_General_CP1_CI_AS.',
                },
            };
        }

        // Build CREATE DATABASE command
        let createCommand = `CREATE DATABASE ${quoteIdentifier(databaseName)}`;

        // File placement follows the instance defaults, so this works on Windows and Linux.
        // Both properties exist since SQL Server 2012; if unavailable, the server picks files and sizes.
        const pathsResult = await pool.request().query(`
            SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(4000)) AS dataPath,
                   CAST(SERVERPROPERTY('InstanceDefaultLogPath') AS NVARCHAR(4000)) AS logPath
        `);
        const dataPath: string | null = pathsResult.recordset[0]?.dataPath ?? null;
        const logPath: string | null = pathsResult.recordset[0]?.logPath ?? null;

        if (dataPath && logPath) {
            const initialSize = initialSizeMB !== undefined ? toSqlInt(initialSizeMB, 8, 1, 16_777_216) : undefined;
            const maxSize = maxSizeMB !== undefined ? toSqlInt(maxSizeMB, 0, 1, 16_777_216) : undefined;
            const fileGrowth = fileGrowthMB !== undefined ? toSqlInt(fileGrowthMB, 256, 1, 1_048_576) : undefined;

            const dataFileOptions: string[] = [];
            if (initialSize) {
                dataFileOptions.push(`SIZE = ${initialSize}MB`);
            }
            dataFileOptions.push(`MAXSIZE = ${maxSize ? maxSize + 'MB' : 'UNLIMITED'}`);
            dataFileOptions.push(`FILEGROWTH = ${fileGrowth ? fileGrowth + 'MB' : '256MB'}`);

            createCommand += ` ON PRIMARY (NAME = ${quoteNString(databaseName)}, FILENAME = ${quoteNString(`${dataPath}${databaseName}.mdf`)}, ${dataFileOptions.join(', ')})`;

            const logFileSize = initialSize ? Math.round(Math.max(initialSize / 4, 8)) : 8;
            const logFileMaxSize = maxSize ? Math.round(Math.max(maxSize / 4, 512)) + 'MB' : 'UNLIMITED';
            const logFileGrowth = fileGrowth ? Math.round(Math.max(fileGrowth / 4, 64)) : 64;

            createCommand += ` LOG ON (NAME = ${quoteNString(`${databaseName}_log`)}, FILENAME = ${quoteNString(`${logPath}${databaseName}_log.ldf`)}, SIZE = ${logFileSize}MB, MAXSIZE = ${logFileMaxSize}, FILEGROWTH = ${logFileGrowth}MB)`;
        }

        // Add COLLATE if specified (must come after LOG ON); validated above
        if (collation) {
            createCommand += ` COLLATE ${collation}`;
        }

        // Execute CREATE DATABASE
        await pool.request().query(createCommand);

        // Get created database info
        const newDbInfo = await pool
            .request()
            .input('dbName', databaseName)
            .query(`
                SELECT 
                    name AS databaseName,
                    database_id AS databaseId,
                    create_date AS createdAt,
                    collation_name AS collation,
                    state_desc AS state
                FROM sys.databases 
                WHERE name = @dbName
            `);

        const dbInfo = newDbInfo.recordset[0];

        return {
            success: true,
            data: {
                databaseName: dbInfo.databaseName,
                databaseId: dbInfo.databaseId,
                createdAt: dbInfo.createdAt,
                collation: dbInfo.collation,
                state: dbInfo.state,
                message: `Database '${databaseName}' created successfully.`,
            },
        };
    } catch (err) {
        return mapSqlError(err, `CREATE DATABASE [${databaseName}]`);
    }
}
