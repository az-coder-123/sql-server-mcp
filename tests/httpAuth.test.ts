import { describe, expect, it } from 'vitest';
import { extractApiKey, formatHostForUrl, isLoopbackHost, isValidApiKey } from '../src/utils/httpAuth';

describe('httpAuth', () => {
    describe('extractApiKey', () => {
        it('extracts token from Authorization Bearer header', () => {
            expect(extractApiKey({ authorization: 'Bearer my-token' })).toBe('my-token');
        });

        it('handles case-insensitive Bearer scheme and extra whitespace', () => {
            expect(extractApiKey({ authorization: 'bearer   my-token  ' })).toBe('my-token');
        });

        it('falls back to x-api-key header when Authorization is absent', () => {
            expect(extractApiKey({ 'x-api-key': '  key-123  ' })).toBe('key-123');
        });

        it('prefers Authorization Bearer over x-api-key', () => {
            expect(
                extractApiKey({
                    authorization: 'Bearer primary-token',
                    'x-api-key': 'fallback-token',
                })
            ).toBe('primary-token');
        });

        it('returns undefined for missing, non-Bearer, or empty headers', () => {
            expect(extractApiKey({})).toBeUndefined();
            expect(extractApiKey({ authorization: 'Basic dXNlcjpwYXNz' })).toBeUndefined();
            expect(extractApiKey({ authorization: 'Bearer   ' })).toBeUndefined();
            expect(extractApiKey({ 'x-api-key': '   ' })).toBeUndefined();
        });
    });

    describe('isValidApiKey', () => {
        it('returns true when keys match', () => {
            expect(isValidApiKey('secret-key-123', 'secret-key-123')).toBe(true);
        });

        it('returns false for wrong keys of same or different lengths', () => {
            expect(isValidApiKey('secret-key-124', 'secret-key-123')).toBe(false);
            expect(isValidApiKey('short', 'secret-key-123')).toBe(false);
        });

        it('returns false for undefined or empty keys', () => {
            expect(isValidApiKey(undefined, 'secret-key-123')).toBe(false);
            expect(isValidApiKey('', 'secret-key-123')).toBe(false);
            expect(isValidApiKey('secret-key-123', '')).toBe(false);
        });
    });

    describe('formatHostForUrl', () => {
        it('keeps IPv4 and hostnames unchanged', () => {
            expect(formatHostForUrl('127.0.0.1')).toBe('127.0.0.1');
            expect(formatHostForUrl('localhost')).toBe('localhost');
        });

        it('brackets raw IPv6 addresses and preserves already bracketed ones', () => {
            expect(formatHostForUrl('::1')).toBe('[::1]');
            expect(formatHostForUrl('[::1]')).toBe('[::1]');
        });
    });

    describe('isLoopbackHost', () => {
        it('accepts loopback addresses', () => {
            for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '::1', '[::1]', '::ffff:127.0.0.1']) {
                expect(isLoopbackHost(host)).toBe(true);
            }
        });

        it('rejects addresses reachable from other machines', () => {
            for (const host of ['0.0.0.0', '::', '192.168.1.10', '10.0.0.5', 'db.example.com', '128.0.0.1']) {
                expect(isLoopbackHost(host)).toBe(false);
            }
        });
    });
});
