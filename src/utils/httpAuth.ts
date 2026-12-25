import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

/**
 * Extracts an API key from `Authorization: Bearer <token>` or `X-API-Key: <token>`.
 * `Authorization` takes precedence when present.
 */
export function extractApiKey(headers: IncomingHttpHeaders): string | undefined {
    const auth = headers.authorization;
    if (typeof auth === 'string') {
        const match = auth.match(/^Bearer\s+(.+)$/i);
        if (match) {
            const token = match[1].trim();
            if (token.length > 0) {
                return token;
            }
        }
        return undefined;
    }

    const apiKeyHeader = headers['x-api-key'];
    if (typeof apiKeyHeader === 'string') {
        const token = apiKeyHeader.trim();
        if (token.length > 0) {
            return token;
        }
    }

    return undefined;
}

/**
 * Compares the provided API key against the expected secret in constant time.
 */
export function isValidApiKey(provided: string | undefined, expected: string): boolean {
    if (!provided || !expected) {
        return false;
    }

    const providedHash = createHash('sha256').update(provided).digest();
    const expectedHash = createHash('sha256').update(expected).digest();
    return timingSafeEqual(providedHash, expectedHash);
}

/**
 * Brackets raw IPv6 addresses so they format cleanly in `http://<host>:<port>` URLs.
 */
export function formatHostForUrl(host: string): string {
    if (host.includes(':') && !host.startsWith('[')) {
        return `[${host}]`;
    }
    return host;
}

/**
 * True when the bind address only accepts connections from this machine.
 */
export function isLoopbackHost(host: string): boolean {
    const normalized = host.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1');
    return (
        normalized === 'localhost' ||
        normalized === '::1' ||
        /^127(\.\d{1,3}){3}$/.test(normalized) ||
        /^::ffff:127(\.\d{1,3}){3}$/.test(normalized)
    );
}
