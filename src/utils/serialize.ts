/**
 * Converts mssql result values to JSON-safe values: binary as 0x-hex, dates as ISO
 * strings, bigint as decimal strings, CLR types (geography, geometry, hierarchyid)
 * through their own toString.
 */
export function serializeValue(value: unknown): unknown {
    if (value === null || value === undefined) return value;
    if (Buffer.isBuffer(value)) return '0x' + value.toString('hex');
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'object' && 'toString' in value) {
        const typeName = value.constructor?.name;
        if (typeName && typeName !== 'Object' && typeName !== 'Array') {
            return String(value);
        }
    }
    return value;
}

export function serializeRow(row: Record<string, unknown>): Record<string, unknown> {
    const serialized: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(row)) {
        serialized[key] = serializeValue(val);
    }
    return serialized;
}
