export type ChangeType = 'added' | 'modified' | 'removed';

/**
 * Diffs two name -> value maps. Names only in `source` are "removed", only in `target` "added",
 * and in both with unequal values "modified" (the target has moved away from the source).
 */
export function diffMaps<T>(
    source: Map<string, T>,
    target: Map<string, T>,
    equal: (a: T, b: T) => boolean = (a, b) => a === b
): { name: string; changeType: ChangeType; oldValue?: T; newValue?: T }[] {
    const changes: { name: string; changeType: ChangeType; oldValue?: T; newValue?: T }[] = [];
    for (const [name, oldValue] of source) {
        const newValue = target.get(name);
        if (newValue === undefined) {
            changes.push({ name, changeType: 'removed', oldValue });
        } else if (!equal(oldValue, newValue)) {
            changes.push({ name, changeType: 'modified', oldValue, newValue });
        }
    }
    for (const [name, newValue] of target) {
        if (!source.has(name)) {
            changes.push({ name, changeType: 'added', newValue });
        }
    }
    return changes;
}
