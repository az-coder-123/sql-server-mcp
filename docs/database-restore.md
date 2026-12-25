# Restoring a database into SQL Server in Docker

Status: current. Restore a `.bak` file into a SQL Server container (Linux image), with `sqlcmd` or with
this server's tools. Tested with `mcr.microsoft.com/mssql/server` and `mssql-tools18`.

## Prerequisites

- A running container; below it is called `sqlserver`.
- A login with `dbcreator` or `sysadmin` (the examples use `sa`; its password is read from the
  container's `MSSQL_SA_PASSWORD`).
- Free disk space for the restored data and log files.
- For the MCP tools: the server connects with that login. A `db_datareader` login cannot restore.

The examples use this helper (bash):

```bash
sql() {
  docker exec sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -C \
    -P "$(docker exec sqlserver printenv MSSQL_SA_PASSWORD)" -Q "$1"
}
```

## Steps

| # | Step | With `sqlcmd` | With MCP tools |
| --- | --- | --- | --- |
| 1 | Copy the file into the container (SQL Server cannot read host paths) | `docker exec sqlserver mkdir -p /var/opt/mssql/backup`<br>`docker cp ./MyDb.bak sqlserver:/var/opt/mssql/backup/MyDb.bak` | — (same `docker cp`) |
| 2 | List the logical file names in the backup | `sql "RESTORE FILELISTONLY FROM DISK = '/var/opt/mssql/backup/MyDb.bak'"` | `get_backup_file_list`, `get_backup_header` |
| 3 | Check open connections to the target database | `sql "SELECT DB_NAME(database_id) AS db, COUNT(*) AS sessions FROM sys.dm_exec_sessions WHERE database_id > 0 GROUP BY database_id"` | `check_database_connections` |
| 4 | Restore, moving files to Linux paths | see below | `restore_database` |
| 5 | Verify | `sql "SELECT name, state_desc FROM sys.databases WHERE name = 'MyDb'"` | `get_database_summary` |

Step 4 with `sqlcmd` (logical names from step 2):

```bash
sql "
ALTER DATABASE [MyDb] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;  -- only if MyDb already exists
RESTORE DATABASE [MyDb] FROM DISK = '/var/opt/mssql/backup/MyDb.bak'
WITH REPLACE,
     MOVE 'MyDb_Data' TO '/var/opt/mssql/data/MyDb.mdf',
     MOVE 'MyDb_Log'  TO '/var/opt/mssql/data/MyDb_log.ldf';
ALTER DATABASE [MyDb] SET MULTI_USER;
"
```

Step 4 with the `restore_database` tool:

```json
{
  "databaseName": "MyDb",
  "backupPath": "/var/opt/mssql/backup/MyDb.bak",
  "withReplace": true,
  "autoDisconnect": true,
  "fileMoves": {
    "MyDb_Data": "/var/opt/mssql/data/MyDb.mdf",
    "MyDb_Log": "/var/opt/mssql/data/MyDb_log.ldf"
  }
}
```

`autoDisconnect` sets the database to `SINGLE_USER` before the restore and back to `MULTI_USER`
afterwards, also when the restore fails. `withReplace` overwrites an existing database: back it up
first if it holds data you need.

## Notes

- A backup taken on Windows stores Windows file paths; on Linux every data and log file needs a `MOVE`
  (`fileMoves`).
- Check the collation after the restore (`get_database_summary`) if the application depends on it.

## Errors

| Message | Cause | Fix |
| --- | --- | --- |
| `Cannot open backup device` / `RESTORE … is terminating abnormally` | The path is on the host, not in the container | Copy the file in (step 1) and use the container path |
| `exec: "/opt/mssql-tools/bin/sqlcmd": no such file or directory` | Newer images ship `mssql-tools18` | Use `/opt/mssql-tools18/bin/sqlcmd` (with `-C` to trust the certificate) |
| `Exclusive access could not be obtained because the database is in use` | Open sessions | `SINGLE_USER WITH ROLLBACK IMMEDIATE` first, or `autoDisconnect: true` |
| `Directory lookup for the file … failed` | A file kept its Windows path | Add a `MOVE` / `fileMoves` entry for every logical file |
