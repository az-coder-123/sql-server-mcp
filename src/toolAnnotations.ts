import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';

/**
 * MCP tool annotations (spec 2025-03-26+). They are hints for clients, e.g. to ask the
 * user before calling a tool that changes server state. Every tool talks only to the
 * configured SQL Server, so openWorldHint is false throughout.
 *
 * Tools not listed below are read-only. A tool that writes must be added here.
 */

const READ_ONLY: ToolAnnotations = {
    readOnlyHint: true,
    openWorldHint: false,
};

/** Changes server state and can overwrite or interrupt existing work. */
export const DESTRUCTIVE_TOOLS: Readonly<Record<string, ToolAnnotations>> = {
    // RESTORE ... WITH REPLACE overwrites the target database.
    restore_database: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    // BACKUP ... WITH FORMAT overwrites an existing backup file at the same path.
    backup_database: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    // ALTER DATABASE ... SET SINGLE_USER (optionally WITH ROLLBACK IMMEDIATE) ends other sessions.
    disconnect_database_users: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    // KILL rolls back the sessions' open transactions.
    kill_database_sessions: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
};

/** Changes server state additively, without touching existing data. */
export const ADDITIVE_WRITE_TOOLS: Readonly<Record<string, ToolAnnotations>> = {
    create_database: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

export function annotationsFor(toolName: string): ToolAnnotations {
    return DESTRUCTIVE_TOOLS[toolName] ?? ADDITIVE_WRITE_TOOLS[toolName] ?? READ_ONLY;
}
