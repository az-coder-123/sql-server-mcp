import { McpServer, ToolCallback } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AnySchema, ZodRawShapeCompat } from '@modelcontextprotocol/sdk/server/zod-compat.js';

import { annotationsFor } from '../toolAnnotations';

/** Registers one tool on a server. */
export type ToolDefinition = (server: McpServer) => void;

/**
 * Declares a tool. Annotations come from toolAnnotations.ts by name, so a writing tool
 * cannot be registered without its readOnlyHint/destructiveHint.
 */
export function tool<Args extends undefined | ZodRawShapeCompat | AnySchema = undefined>(
    name: string,
    config: { description: string; inputSchema?: Args },
    handler: ToolCallback<Args>
): ToolDefinition {
    return (server) => {
        server.registerTool(name, { ...config, annotations: annotationsFor(name) }, handler);
    };
}
