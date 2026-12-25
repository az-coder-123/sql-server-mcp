# Documentation index

Start here. Each guide owns one topic; the [README](../README.md) owns features, the tool list,
configuration variables and the security model.

| Task or question | Read first | Read when needed |
| --- | --- | --- |
| Install and connect a client | [README: Quick Start](../README.md#quick-start) | [client-setup.md](client-setup.md) |
| Configure Claude, Copilot, Cursor, Cline, Windsurf or Gemini CLI | [client-setup.md](client-setup.md) | [README: Configuration](../README.md#configuration) |
| Several databases or projects | [client-setup.md: Several databases](client-setup.md#several-databases-or-projects) | — |
| Run one shared server over HTTP; API key, reverse proxy, sessions | [http-transport.md](http-transport.md) | [client-setup.md: HTTP](client-setup.md#http-configurations) |
| Call the server from application code | [http-transport.md: From your own code](http-transport.md#from-your-own-code) | [rest-wrapper.md](rest-wrapper.md) |
| What a tool does, whether it writes | [README: Available Tools](../README.md#available-tools) | [src/registry/](../src/registry/) (input schemas) |
| What is blocked and why | [README: Security](../README.md#security) | [src/utils/sqlValidator.ts](../src/utils/sqlValidator.ts) |
| Restore a `.bak` into Docker | [database-restore.md](database-restore.md) | — |
| Connection or startup errors | [client-setup.md: Troubleshooting](client-setup.md#troubleshooting) | [http-transport.md: Troubleshooting](http-transport.md#troubleshooting) |
| Contribute: architecture, rules, quality gates | [AGENTS.md](../AGENTS.md) | [lessons-learned/catalog-sql.md](lessons-learned/catalog-sql.md) (writing T-SQL for a tool) |
