/** A foreign key edge: the parent (referencing) table points at the referenced table. */
export interface ForeignKeyEdge {
    parentSchema: string;
    parentTable: string;
    referencedSchema: string;
    referencedTable: string;
    constraintName: string;
}

export interface ForeignKeyCycle {
    /** Tables in the cycle, as schema.table, sorted. */
    tables: string[];
    /** Foreign keys whose both ends are in the cycle, sorted. */
    constraints: string[];
}

const parentOf = (e: ForeignKeyEdge) => `${e.parentSchema}.${e.parentTable}`;
const referencedOf = (e: ForeignKeyEdge) => `${e.referencedSchema}.${e.referencedTable}`;

/**
 * Groups the tables that reach each other through foreign keys (strongly connected
 * components, Tarjan's algorithm). A group of two or more tables, or a table that
 * references itself, is a cycle.
 */
export function findForeignKeyCycles(edges: ForeignKeyEdge[]): ForeignKeyCycle[] {
    const next = new Map<string, string[]>();
    for (const e of edges) {
        next.set(parentOf(e), [...(next.get(parentOf(e)) ?? []), referencedOf(e)]);
        if (!next.has(referencedOf(e))) next.set(referencedOf(e), []);
    }
    const index = new Map<string, number>();
    const low = new Map<string, number>();
    const stack: string[] = [];
    const onStack = new Set<string>();
    const components: string[][] = [];

    const visit = (node: string) => {
        index.set(node, index.size);
        low.set(node, index.get(node)!);
        stack.push(node);
        onStack.add(node);
        for (const target of next.get(node)!) {
            if (!index.has(target)) {
                visit(target);
                low.set(node, Math.min(low.get(node)!, low.get(target)!));
            } else if (onStack.has(target)) {
                low.set(node, Math.min(low.get(node)!, index.get(target)!));
            }
        }
        if (low.get(node) === index.get(node)) {
            const component: string[] = [];
            let member: string;
            do {
                member = stack.pop()!;
                onStack.delete(member);
                component.push(member);
            } while (member !== node);
            components.push(component);
        }
    };
    for (const node of next.keys()) {
        if (!index.has(node)) visit(node);
    }

    return components
        .filter((c) => c.length > 1 || next.get(c[0])!.includes(c[0]))
        .map((c) => {
            const members = new Set(c);
            const constraints = edges.filter((e) => members.has(parentOf(e)) && members.has(referencedOf(e)));
            return { tables: [...c].sort(), constraints: [...new Set(constraints.map((e) => e.constraintName))].sort() };
        });
}
