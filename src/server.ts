import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { registerExplorationTools } from './registry/exploration';
import { registerDataAnalysisTools } from './registry/dataAnalysis';
import { registerDesignTools } from './registry/design';
import { registerDocumentationTools } from './registry/documentation';
import { registerSecurityTools } from './registry/security';
import { registerAdministrationTools } from './registry/administration';

export const SERVER_NAME = 'sql-server-mcp';
export const SERVER_VERSION = '1.0.0';

const SERVER_INSTRUCTIONS = [
    'Tools for exploring and analysing a Microsoft SQL Server instance.',
    'Start with list_databases, list_tables and describe_table before writing queries;',
    'use execute_read_query only for SELECT statements (results are row-limited).',
    'Tools annotated destructiveHint=true (restore_database, backup_database, disconnect_database_users,',
    'kill_database_sessions) change server state: confirm with the user before calling them.',
].join(' ');

/** Builds an MCP server with every tool registered; one per stdio process or HTTP session. */
export function createMcpServer(): McpServer {
    const server = new McpServer(
        {
            name: SERVER_NAME,
            version: SERVER_VERSION,
        },
        {
            capabilities: {
                tools: {},
            },
            instructions: SERVER_INSTRUCTIONS,
        }
    );

    registerExplorationTools(server);
    registerDataAnalysisTools(server);
    registerDesignTools(server);
    registerDocumentationTools(server);
    registerSecurityTools(server);
    registerAdministrationTools(server);

    return server;
}
