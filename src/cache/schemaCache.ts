import NodeCache from 'node-cache';
import { getConfig } from '../config/database';

let cache: NodeCache | null = null;

function getCache(): NodeCache {
    if (!cache) {
        const config = getConfig();
        cache = new NodeCache({
            stdTTL: config.cacheTtlSeconds,
            checkperiod: Math.floor(config.cacheTtlSeconds / 4),
            useClones: false,
        });
    }
    return cache;
}

function buildKey(...parts: string[]): string {
    return parts.filter(Boolean).join(':');
}

export function getCached<T>(category: string, ...keyParts: string[]): T | undefined {
    return getCache().get<T>(buildKey(category, ...keyParts));
}

export function setCached<T>(value: T, category: string, ...keyParts: string[]): void {
    getCache().set(buildKey(category, ...keyParts), value);
}

export function invalidateCache(): void {
    getCache().flushAll();
}
