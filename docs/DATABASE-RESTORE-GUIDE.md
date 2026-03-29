# Hướng dẫn Restore Database trên SQL Server (Docker)

## Tổng quan

Tài liệu này hướng dẫn cách restore database từ file `.bak` khi SQL Server đang chạy trong Docker container trên macOS.

---

## Điều kiện tiên quyết

- SQL Server đang chạy trong Docker container (tên container: `sqlserver`)
- File backup `.bak` có sẵn trên máy local
- Có quyền truy cập SA hoặc tài khoản có quyền RESTORE

---

## Quy trình restore

### Bước 1: Copy file backup vào Docker container

SQL Server trong Docker không thể truy cập trực tiếp file trên macOS. Bạn cần copy file backup vào container trước:

```bash
docker cp <đường_dẫn_file_local> sqlserver:/var/opt/mssql/backup/<tên_file>.bak
```

**Ví dụ:**
```bash
docker cp ~/Documents/backups/my_database.bak sqlserver:/var/opt/mssql/backup/my_database.bak
```

---

### Bước 2: Kiểm tra thông tin file backup

Xác định tên database và các file data/log trong backup:

```bash
docker exec sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$(docker exec sqlserver printenv MSSQL_SA_PASSWORD)" -C -Q "RESTORE FILELISTONLY FROM DISK = '/var/opt/mssql/backup/<tên_file>.bak'"
```

**Output mẫu:**
```
LogicalName          PhysicalName                                                   Type
-------------------- -------------------------------------------------------------- -----
MyDatabase_Data      C:\...\MyDatabase.mdf                                         D
MyDatabase_Log       C:\...\MyDatabase_log.ldf                                     L
```

Ghi lại `LogicalName` vì cần dùng cho bước tiếp theo.

---

### Bước 3: Kiểm tra database có đang được sử dụng không

Nếu database đã tồn tại và đang có kết nối, cần ngắt trước khi restore:

```bash
docker exec sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$(docker exec sqlserver printenv MSSQL_SA_PASSWORD)" -C -Q "SELECT DB_NAME(database_id) as DBName, COUNT(*) as Connections FROM sys.dm_exec_sessions GROUP BY database_id"
```

---

### Bước 4: Restore database

#### Cách 1: Restore qua Docker (Khuyến nghị)

```bash
docker exec sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$(docker exec sqlserver printenv MSSQL_SA_PASSWORD)" -C -Q "
ALTER DATABASE [Tên_Database] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
RESTORE DATABASE [Tên_Database] 
FROM DISK = '/var/opt/mssql/backup/<tên_file>.bak' 
WITH REPLACE, 
MOVE 'LogicalName_Data' TO '/var/opt/mssql/data/<Tên_Database>.mdf', 
MOVE 'LogicalName_Log' TO '/var/opt/mssql/data/<Tên_Database>_log.ldf';
ALTER DATABASE [Tên_Database] SET MULTI_USER;
"
```

#### Cách 2: Qua MCP Tool

```json
{
  "tool": "restore_database",
  "arguments": {
    "databaseName": "Tên_Database",
    "backupPath": "/var/opt/mssql/backup/<tên_file>.bak",
    "withReplace": true,
    "fileMoves": {
      "LogicalName_Data": "/var/opt/mssql/data/<Tên_Database>.mdf",
      "LogicalName_Log": "/var/opt/mssql/data/<Tên_Database>_log.ldf"
    }
  }
}
```

---

### Bước 5: Xác nhận restore thành công

```bash
docker exec sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$(docker exec sqlserver printenv MSSQL_SA_PASSWORD)" -C -Q "SELECT name, state_desc FROM sys.databases WHERE name = 'Tên_Database'"
```

Hoặc qua MCP:
```json
{
  "tool": "get_database_summary",
  "arguments": {
    "databaseName": "Tên_Database"
  }
}
```

---

## Các lỗi thường gặp và cách khắc phục

### Lỗi 1: Không thể truy cập file backup

**Thông báo lỗi:**
```
RESTORE HEADERONLY is terminating abnormally.
```

**Nguyên nhân:** File backup nằm trên macOS, SQL Server trong Docker không thể truy cập.

**Giải pháp:** Copy file vào container trước (xem Bước 1).

---

### Lỗi 2: Đường dẫn sqlcmd sai

**Thông báo lỗi:**
```
exec: "/opt/mssql-tools/bin/sqlcmd": no such file or directory
```

**Nguyên nhân:** Phiên bản SQL Server mới sử dụng `mssql-tools18`.

**Giải pháp:** Sử dụng đường dẫn `/opt/mssql-tools18/bin/sqlcmd`.

---

### Lỗi 3: Database đang được sử dụng

**Thông báo lỗi:**
```
Exclusive access could not be obtained because the database is in use.
```

**Nguyên nhân:** Có kết nối đang truy cập database.

**Giải pháp:** Đặt database về `SINGLE_USER` mode trước khi restore:
```sql
ALTER DATABASE [DB_Name] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
-- Restore database
ALTER DATABASE [DB_Name] SET MULTI_USER;
```

---

### Lỗi 4: MCP Tool không hiển thị chi tiết lỗi

**Vấn đề:** MCP `restore_database` tool chỉ trả về error code chung chung, không có thông tin chi tiết.

**Giải pháp:** Sử dụng `sqlcmd` trực tiếp qua Docker để xem thông báo lỗi đầy đủ.

---

## Lưu ý quan trọng

1. **Backup trước khi restore:** Nếu database đang tồn tại và có dữ liệu quan trọng, hãy backup trước khi restore.

2. **FileMoves:** Khi restore từ Windows backup sang Linux container, cần sử dụng `MOVE` để chỉ định lại đường dẫn file vì Windows paths trong backup không hợp lệ trên Linux.

3. **Quyền truy cập:** Đảm bảo user `sa` hoặc user thực hiện restore có quyền `dbcreator` hoặc `sysadmin`.

4. **Disk space:** Kiểm tra đủ dung lượng ổ đĩa trước khi restore.

5. **Collation:** Kiểm tra collation của database sau restore để đảm bảo tương thích với ứng dụng.

---

## Quick Reference

| Task | Command |
|------|---------|
| Copy file vào container | `docker cp <local_path> sqlserver:/var/opt/mssql/backup/` |
| Xem file list trong backup | `RESTORE FILELISTONLY FROM DISK = '<path>'` |
| Restore database | `RESTORE DATABASE [DB] FROM DISK = '<path>' WITH REPLACE, MOVE ...` |
| Kiểm tra database | `SELECT name FROM sys.databases` |
| Ngắt kết nối | `ALTER DATABASE [DB] SET SINGLE_USER WITH ROLLBACK IMMEDIATE` |
| Kết nối lại | `ALTER DATABASE [DB] SET MULTI_USER` |

---

## Môi trường đã test

- **OS:** macOS Tahoe
- **SQL Server:** Docker container (mcr.microsoft.com/mssql/server)
- **Tools:** sqlcmd v18, MCP sql-server-mcp
- **Ngày test:** 2026-03-29