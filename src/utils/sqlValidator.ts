import { Parser } from 'node-sql-parser';
import { getConfig } from '../config/database';
import { SqlValidationResult } from '../types';

const DESTRUCTIVE_KEYWORDS = /\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|CREATE|EXEC|EXECUTE|GRANT|REVOKE|MERGE|SHUTDOWN|KILL|RECONFIGURE|BULK|OPENROWSET|OPENDATASOURCE|XP_|SP_)\b/i;

const parser = new Parser();

/**
 * Validates that a SQL query is read-only SELECT or CTE.
 * Uses AST parsing with regex fallback for T-SQL edge cases.
 */
export function validateQuery(sqlQuery: string): SqlValidationResult {
    const trimmed = sqlQuery.trim();

    if (!trimmed) {
        return { valid: false, error: 'Query cannot be empty.' };
    }

    // Check for safe USE + SELECT pattern first (before other validations)
    const useSelectPattern = /^\s*USE\s+\[?[\w.-]+\]?\s*;\s*(SELECT|WITH)\b/i;
    const isUseSelectPattern = useSelectPattern.test(trimmed);

    // Block semicolons that could introduce multi-statement injection
    // BUT allow safe pattern: USE [DatabaseName]; SELECT ...
    if (trimmed.includes(';')) {
        const withoutStrings = trimmed.replace(/'[^']*'/g, '');
        if (withoutStrings.includes(';')) {
            if (!isUseSelectPattern) {
                return { valid: false, error: 'Multi-statement queries are not allowed. Remove semicolons (;) from your query.' };
            }
        }
    }

    // Block destructive keywords
    const withoutStrings = trimmed.replace(/'[^']*'/g, '');
    if (DESTRUCTIVE_KEYWORDS.test(withoutStrings)) {
        const match = withoutStrings.match(DESTRUCTIVE_KEYWORDS);
        return {
            valid: false,
            error: `Destructive keyword "${match?.[1]?.toUpperCase()}" detected. Only SELECT queries are allowed.`,
        };
    }

    // For USE + SELECT pattern, skip AST parsing and just validate the SELECT part
    if (isUseSelectPattern) {
        // Extract the SELECT part after the USE statement
        const selectPart = trimmed.replace(/^\s*USE\s+\[?[\w.-]+\]?\s*;\s*/i, '');
        // Validate that the SELECT part is safe
        if (!/^\s*(SELECT|WITH)\b/i.test(selectPart)) {
            return { valid: false, error: 'Query must start with SELECT or WITH (CTE).' };
        }
        if (DESTRUCTIVE_KEYWORDS.test(selectPart.replace(/'[^']*'/g, ''))) {
            const match = selectPart.replace(/'[^']*'/g, '').match(DESTRUCTIVE_KEYWORDS);
            return {
                valid: false,
                error: `Destructive keyword "${match?.[1]?.toUpperCase()}" detected. Only SELECT queries are allowed.`,
            };
        }
    } else {
        // Try AST parsing for robust validation
        try {
            const ast = parser.astify(trimmed, { database: 'TransactSQL' });
            const statements = Array.isArray(ast) ? ast : [ast];

            if (statements.length > 1) {
                return { valid: false, error: 'Multi-statement queries are not allowed.' };
            }

            const stmt = statements[0];
            if (stmt.type !== 'select') {
                return { valid: false, error: `Only SELECT queries are allowed. Found: ${stmt.type?.toUpperCase()}.` };
            }
        } catch {
            // AST parser may fail on some valid T-SQL syntax (e.g. advanced CTEs, CROSS APPLY).
            // Fall back to regex check: query must start with SELECT or WITH.
            if (!/^\s*(SELECT|WITH)\b/i.test(trimmed)) {
                return { valid: false, error: 'Query must start with SELECT or WITH (CTE).' };
            }
        }
    }

    // Inject TOP N if not already present
    const sanitizedQuery = injectRowLimit(trimmed);

    return { valid: true, sanitizedQuery };
}

/**
 * Injects TOP N into a SELECT query if no TOP or OFFSET…FETCH is present.
 */
function injectRowLimit(query: string): string {
    const config = getConfig();
    const limit = config.queryRowLimit;
    const upper = query.toUpperCase();

    // Skip injection if query already has TOP or OFFSET...FETCH
    if (/\bTOP\s+\d+/i.test(query)) {
        return query;
    }
    if (/\bOFFSET\b.*\bFETCH\s+NEXT\b/i.test(query)) {
        return query;
    }

    // For CTE queries (WITH ... AS (...) SELECT ...), inject TOP into the final SELECT
    const cteMatch = query.match(/^(\s*WITH\b[\s\S]+\)\s*)(SELECT)\b/i);
    if (cteMatch) {
        return `${cteMatch[1]}SELECT TOP ${limit} ${query.slice(cteMatch[0].length).replace(/^\s*SELECT\s*/i, '')}`;
    }

    // Standard SELECT — inject TOP after SELECT keyword
    return query.replace(/^\s*SELECT\b/i, `SELECT TOP ${limit}`);
}
