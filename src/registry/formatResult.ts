import { ToolResult } from '../types';

/** Maps a handler result to an MCP tool result: JSON text, with isError set for failures. */
export function formatResult(result: ToolResult) {
    if (result.success) {
        return {
            content: [{ type: 'text' as const, text: JSON.stringify(result.data, null, 2) }],
        };
    }
    return {
        content: [{ type: 'text' as const, text: JSON.stringify(result.error, null, 2) }],
        isError: true,
    };
}
