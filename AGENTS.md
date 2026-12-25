# AGENTS.md — sql-server-mcp

Single source of truth for AI assistants (Claude Code, Cline, Codex, Cursor,
Copilot…) and contributors. `CLAUDE.md` and `.clinerules` only point here.

## Part 1 — Mandatory rules

### 1.1 Locate the shared rules

0. Classify the request first. A question or explanation that changes no file →
   skip steps 3–6 and the shared parts of Part 3; answer from the code with
   path:line. If any file may change, or in doubt, it is a change task.
1. `<AIW>` is the absolute path of `ai-workflows`, taken from the first valid
   source (existing directory containing `<AIW>/CHANGELOG.md`, `<AIW>/INDEX.md`,
   `<AIW>/core/workflow.md`, `<AIW>/core/code-standards.md` + §1.2 stack files):
   `.ai-workflows.local` at the repo root (one line), then `AI_WORKFLOWS_HOME`. Never guess.
2. Neither source is valid (fresh clone, CI, remote agent) → work with this file
   only and **skip every instruction referring to `<AIW>`**. Tell the user once
   that shared rules are unavailable until they run `scripts/setup.sh`
   (`scripts\setup.ps1` on Windows) from `ai-workflows` or set `AI_WORKFLOWS_HOME`.
3. If startup context already contains `[aiw-lookup]` (from the SessionStart hook
   `<AIW>/tools/aiw-lookup.sh`), do not re-run. Otherwise run this once per
   session as a single shell call (serves steps 1, 2, 5, 6):

   ```bash
   is_valid_aiw() {
     local d="$1"
     [ -n "$d" ] && [ -d "$d" ] && [ -f "$d/CHANGELOG.md" ] && [ -f "$d/INDEX.md" ] &&
       [ -f "$d/core/workflow.md" ] && [ -f "$d/core/code-standards.md" ]
   }
   AIW=""
   if [ -f .ai-workflows.local ]; then
     cand=$(tr -d '\r\n' < .ai-workflows.local | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
     is_valid_aiw "$cand" && AIW="$cand"
   fi
   if [ -z "$AIW" ] && is_valid_aiw "${AI_WORKFLOWS_HOME:-}"; then AIW="$AI_WORKFLOWS_HOME"; fi
   if [ -n "$AIW" ]; then
     grep -m1 -oE '^- C-[0-9]{3}' "$AIW/CHANGELOG.md"
     git -C "$AIW" fetch -q 2>/dev/null; git -C "$AIW" status -sb 2>/dev/null | head -1
     git -C "$AIW" rev-parse --short HEAD 2>/dev/null || echo "shared rules: not a git checkout"
   else echo "AIW not found"; fi
   ```

   "AIW not found" → step 2. Setup preloads `core/workflow.md` and `core/code-standards.md`
   (Claude Code `CLAUDE.local.md`, Antigravity `.agents/rules/`) and `<AIW>/stacks/rules/` on
   matching files; never re-read what is in context, also for later requests. Not
   preloaded → read those and the stack rules of 1.2 in one call. Depth: `core/workflow.md`
   §1; Standard also reads `<AIW>/INDEX.md` and its routes.
4. Precedence is the user's explicit instruction > this file > `<AIW>/stacks/*` >
   `<AIW>/core/*` (safety exception: `<AIW>/core/workflow.md §3`); code standards are only
   tightened here (`<AIW>/core/adoption.md` rule 3). Do not edit `<AIW>` during project
   work; propose changes through `<AIW>/workflows/contribute-upstream.md`.
5. Compare the newest changelog ID from step 3 with the value below. `pending` →
   remind the user once to confirm the baseline. Lower → tell the user once and
   summarize only the newer entries. Set the value to the newest ID only after the
   user confirms.
6. If the git status from step 3 shows behind its remote → tell the user once (another
   machine may use newer rules); do not pull yourself. Fetch fails (offline) → skip
   silently. Name the commit you used in the report (`<AIW>/core/workflow.md §4`).

Shared rules reviewed up to: C-063

### 1.2 Stack rules

- MCP server → `<AIW>/stacks/mcp-server.md`

### 1.3 Overrides

Project decisions that replace core defaults; every row needs a reason
(`core/adoption.md`). Rows not listed follow core. Safety-weakening overrides need
the user's explicit approval.

| Topic | Decision | Reason | Core reference |
|---|---|---|---|
| Integration mode | B: branch + pull request to `main` | Public repository that accepts outside contributions; reviews have caught security defects | `core/git-integration.md` |
| Docs-only exemption | None: docs follow mode B too | README is the user manual for tool safety and configuration | `core/git-integration.md` |
| CI | None: the local gate in 1.6 is the evidence | No CI is configured; the gate needs no database | `core/verification.md` |
| Intake confirmation | Wait for confirmation (default) | Core default | `core/workflow.md §1` |
| Size limits | File < 250 lines (`tests/fileSize.test.ts`), function ≤ 50 lines (`tests/functionSize.test.ts`; test files exempt: `describe` callbacks are grouping blocks) | Core default | `core/code-standards.md` |
| Commit message language | English (mandatory) | Maintainer's decision; matches the history and outside contributors | `core/git-integration.md` |
| Code comment language | English (mandatory): comments, JSDoc, log and error messages in code | Maintainer's decision; public repository with outside contributors | `core/code-standards.md` |
| Project language | English only in every tracked file: code, comments, docs, test data, commits, PR text | Maintainer's decision; public repository | |
| Response language | Vietnamese (chat replies only; files and commits stay English) | The maintainer writes in Vietnamese | |

### 1.4 Roles for self-review

Default list (`core/workflow.md §2`) plus:

- **Security reviewer:** every tool argument is model-written; check quoting, read-only guarantees, HTTP auth.
- **SQL Server DBA:** T-SQL validity on Windows and Linux instances, required permissions, effect on other sessions.
- **MCP client integrator:** protocol conformance, tool annotations and descriptions as seen by clients, config examples.

### 1.5 Protected zones

| Area | Path | Constraint |
|---|---|---|
| Read-only query validator | `src/utils/sqlValidator.ts` | Any change adds a bypass test to `tests/sqlValidator.test.ts` that fails on the old code |
| Inlined SQL values | `src/utils/sqlQuote.ts`, `src/tools/*.ts` | Values reach SQL only via `request.input()` or these helpers; hostile-input test in `tests/sqlInjection.test.ts` |
| Tool annotations | `src/toolAnnotations.ts` | A tool that writes is listed here in the same commit that adds it |
| HTTP exposure | `src/http.ts`, `src/httpSessions.ts`, `src/index.ts`, `src/utils/httpAuth.ts`, `rest-wrapper.js` | Loopback default, auth required off loopback, Host validation: changes run the HTTP smoke (stack §3) |
| Credentials | `.vscode/`, `.env*`, docs | No real passwords or hosts; examples use placeholders |

### 1.6 Quality gates

Run on the exact commit being reported. Start from section 3 (Verification gates)
of each stack file in 1.2 and pin the exact commands here; add section 4 of each
stack file to your Definition of Done. Lint enables every rule `<AIW>/stacks/rules/` names.
Claude Code runs the next line on each edited file (`{file}` = path; `none` = off; re-run setup).

Lint on edit: `none`

```text
npm ci
npm run typecheck
npm run test:coverage          # unit + protocol tests (no database needed); fails below the vitest.config.ts thresholds
npm run build
npm run smoke:stdio            # stdout carries JSON-RPC only; tools/list non-empty
npm audit --omit=dev           # high/critical block
git status --short             # must be empty
```

No linter yet: adding ESLint with the rules `<AIW>/stacks/rules/` names is pending (deferred register below).
HTTP changes also run the HTTP smoke of `<AIW>/stacks/mcp-server.md` §3.

### 1.7 Project code standards

Applied after core and stack code standards; rules here only add or tighten (a looser
limit is an Override row in 1.3). Each rule names its check.

| Rule | Check (lint rule, test or grep) |
|---|---|
| `execute_read_query` accepts only a single SELECT/WITH statement: AST parse with `node-sql-parser`, statement-separating `;` rejected, destructive keywords blocked | `tests/sqlValidator.test.ts` |
| `TOP N` is injected only when the query has no `TOP` or `OFFSET…FETCH`; default 100 rows | `tests/sqlValidator.test.ts` |
| Request timeout 30 s; responses over 1 MB truncated with a warning | `src/config/database.ts`, `QUERY_TIMEOUT_MS`/`PAYLOAD_MAX_BYTES` in README |
| Tool handlers return `ToolResult`; failures map through `mapSqlError` with a suggestion | `tests/errorMapper.test.ts` |
| Every registered tool is documented in README with its write status | `tests/server.test.ts` (README tool tables vs `tools/list`) |

## Part 2 — Project knowledge and context

### Tech stack (detected)

| Item | Detected |
|---|---|
| Languages / frameworks | MCP server, TypeScript |
| Package managers | npm |
| Manifests | `package.json` |
| Tooling | none detected |

### Top-level layout

| Path | Purpose |
|---|---|
| `docs/` | User guides; index `docs/README.md` |
| `src/` | Server source (TypeScript, CommonJS) |
| `tests/` | Vitest unit and protocol tests |
| `scripts/` | Gate helpers (`smoke-stdio.mjs`) |
| `vitest.config.ts` | Coverage scope and thresholds for `npm run test:coverage` |
| `rest-wrapper.js`, `example-integration.js` | Optional REST wrapper and its sample client (`docs/rest-wrapper.md`); run from the root `node_modules` |

Docs entry points: `README.md` (users), `docs/README.md` (index).

### Architecture

- `src/index.ts`: entry; loads env, picks transport (`MCP_TRANSPORT`), startup database check, shutdown.
- `src/http.ts`: `resolveHttpConfig()` (env → settings, refuses unauthenticated public binds) and `createHttpApp()` (Host validation, API key, routes); `src/httpSessions.ts`: one transport + server per session, idle sweep.
- `src/server.ts`: `createMcpServer()`: server name, version, instructions; registers every entry of the `src/registry/<group>.ts` arrays.
- `src/registry/<group>.ts`: `<group>Tools` array of `tool(name, { description, inputSchema }, handler)` entries (`tool.ts` adds the annotations); `formatResult.ts` maps `ToolResult` to MCP content.
- `src/toolAnnotations.ts`: which tools write or are destructive; others default to read-only.
- `src/tools/<area>Tools.ts`: handlers; one async function per tool returning `ToolResult`. Helpers without a tool live beside them (e.g. `apiEndpoints.ts`, `alterScripts.ts`, `foreignKeyCycles.ts`). Long SQL is a module-level constant or builder function, not inline in the handler.
- `src/types/<area>.ts`: shared types; import them from `src/types`.
- `src/config/database.ts`: single `mssql` pool (`readOnlyIntent`), startup check, connection error hints.
- `src/utils/`: `sqlValidator` (read-only query guard), `sqlQuote` (quoting, `objectIdSql`), `toolResult` (`toolError`), `errorMapper`, `httpAuth`, `serialize`, `diffMaps`.
- mssql returns `bit` columns as booleans: never compare them with `0`/`1` (`tests/sqlLint.test.ts`). Identifiers cannot be bound: verify against the catalog, then `quoteIdentifier`; never write `[@param]` or `[${value}]`. Resolve names with `objectIdSql()` (QUOTENAME on both parts); `SCHEMA_NAME()` takes a schema id, not an object id (all in `tests/sqlLint.test.ts`).
- `src/cache/schemaCache.ts`: metadata cache (TTL `SCHEMA_CACHE_TTL_SECONDS`).
- New tool: handler in `src/tools/`, a `tool(...)` entry in the matching `src/registry/<group>.ts`, annotation row if it writes, README row.

### Documentation map

- Entry point: `README.md` (features, tools, configuration, security).
- Index: `docs/README.md` (task → read first → read when needed).
- Guides, one topic each: `client-setup.md`, `http-transport.md`, `database-restore.md`, `rest-wrapper.md`.
- Owners: tool list, variables and security model live only in `README.md`; guides link to them.
- Lessons: `docs/lessons-learned/` (`catalog-sql.md`: T-SQL in tools).

### Deferred register

| Item | Why deferred |
|---|---|
| Add ESLint enforcing core and stack code rules; then set "Lint on edit" | Separate change; needs rule tuning on existing code |
| Remove the leaked `sa` password from git history and rotate it | Needs a force-push and the maintainer's decision |

## Part 3 — Knowledge base and contextual workflows

Steps that mention `<AIW>` apply only when the shared rules were found (1.1);
otherwise use the project lessons folder alone. Light depth (`<AIW>/core/workflow.md` §1)
skips the first three bullets.

- **Pick the workflow** for the task type from `<AIW>/INDEX.md` (feature, bug fix,
  code review, capture lesson) and follow its steps.
- **Before touching an area**, search lessons with the command in
  `<AIW>/knowledge-base/README.md` (How to use: lesson titles and keywords only) and the project lessons folder (`docs/lessons-learned/`).
  Print only matching sections with its section command, not whole files.
- **Before planning, reporting done or reviewing**, scan the **Signal** column of
  `<AIW>/knowledge-base/pitfalls/README.md`.
- **After a complex task or bug, or when a review lists lessons**, follow
  `<AIW>/workflows/capture-lesson.md`:
  - project-specific lesson → project lessons folder, same commit as the fix;
  - general lesson → propose it via `<AIW>/workflows/contribute-upstream.md`.
- **A shared rule is wrong, missing, outdated or too strict**, or a stack, workflow
  or template should change → `<AIW>/workflows/contribute-upstream.md`: propose to the
  user, apply as a separate task only after approval, defer into this project's
  deferred register.
