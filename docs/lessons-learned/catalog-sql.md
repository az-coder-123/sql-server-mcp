# Lessons: catalog SQL

Lessons about the T-SQL the tools send. Format: rule, case, check.

## LL-001 · A fake pool does not check SQL: lint the patterns it cannot catch

- **Keywords:** fake database, sys catalog views, OBJECT_ID, SCHEMA_NAME, column does not exist, unit tests pass
- **Rule:** Unit tests run every query against `tests/helpers/fakeDb.ts`, which returns whatever the test routes and
  never parses or binds the SQL. A query that names a column the catalog view lacks, passes the wrong id to a
  metadata function, or builds an unquoted identifier passes every unit test and fails on every real server.
- **Case:** Eight tools passed their tests while broken on SQL Server: `list_constraints` read
  `constraint_object_id` and `definition` from `sys.objects`; `get_user_permissions` read a non-existent
  `is_grant_option`; `get_table_dependencies` and `get_column_usage` passed object ids to `SCHEMA_NAME()`, and the
  latter joined the column to the referencing module; `detect_circular_dependencies` reported every foreign key as
  a cycle; `analyze_table` wrapped raw names in `[...]`; several tools resolved `OBJECT_ID(@schema + '.' + @name)`.
- **Check:** for each new or changed query, confirm every column against the catalog view's documentation, and add
  a rule to `tests/sqlLint.test.ts` when a mistake can recur as a text pattern. Tests on a tool assert the SQL text
  for the fixed mistake, so they fail on the old query.
- **Related:** general form in the shared rules, KB-024 (testing: a fake data layer never runs the query).
