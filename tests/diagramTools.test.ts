import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb } from './helpers/fakeDb';

vi.mock('../src/config/database', async () => (await import('./helpers/fakeDb')).databaseModule);

import { createEntityRelationshipDiagram } from '../src/tools/diagramTools';
import { EntityRelationshipDiagram } from '../src/types';

/** Two tables (Orders references Customers), one view, one unique FK to Profiles. */
function schemaWithData() {
    fakeDb.respond = (sql, inputs) => {
        if (sql.includes('FROM sys.schemas')) return [{ exists: 1 }];
        if (sql.includes('FROM sys.tables t') && sql.includes('ORDER BY t.name')) {
            return [{ tableName: 'Customers' }, { tableName: 'Order Items' }];
        }
        if (sql.includes('FROM sys.views v')) return [{ viewName: 'vTop<10>' }];
        if (sql.includes('sys.columns c') && 'table' in inputs && !sql.includes('is_unique')) {
            return inputs.table === 'Customers'
                ? [
                      { columnName: 'Id', dataType: 'int', isPk: 1 },
                      { columnName: 'Full Name', dataType: 'nvarchar', isPk: null },
                  ]
                : [
                      { columnName: 'Id', dataType: 'int', isPk: 1 },
                      { columnName: 'CustomerId', dataType: 'int', isPk: null },
                  ];
        }
        if (sql.includes('sys.columns c') && 'view' in inputs) return [{ columnName: 'Total', dataType: 'money' }];
        if (sql.includes('sys.foreign_keys')) {
            return [
                { parentTable: 'Order Items', parentColumn: 'CustomerId', refSchema: 'dbo', refTable: 'Customers', refColumn: 'Id', fkName: 'FK_Items_Customers' },
            ];
        }
        if (sql.includes('is_unique')) return [];
        return [];
    };
}

async function diagram(format: 'mermaid' | 'plantuml' | 'dot', includeViews = false): Promise<EntityRelationshipDiagram> {
    const result = await createEntityRelationshipDiagram('dbo', format, includeViews);
    expect(result.error).toBeUndefined();
    return result.data as EntityRelationshipDiagram;
}

beforeEach(() => {
    fakeDb.reset();
    schemaWithData();
});

describe('createEntityRelationshipDiagram', () => {
    it('binds every parameter the foreign key query uses (including @includeViews)', async () => {
        await diagram('mermaid', true);
        const fkQuery = fakeDb.queries.find((q) => q.sql.includes('sys.foreign_keys'));
        for (const name of fkQuery!.sql.match(/@\w+/g)!) {
            expect(fkQuery!.inputs, `${name} is not bound`).toHaveProperty(name.slice(1));
        }
        expect(fkQuery!.inputs.includeViews).toBe(1);
    });

    it('returns nodes with column types and one-to-many edges', async () => {
        const data = await diagram('mermaid', true);
        expect(data.tables.map((t) => [t.id, t.isView])).toEqual([
            ['dbo.Customers', false],
            ['dbo.Order Items', false],
            ['dbo.vTop<10>', true],
        ]);
        expect(data.tables[0]).toMatchObject({ columns: ['Id PK', 'Full Name'], columnTypes: ['int', 'nvarchar'] });
        expect(data.relationships).toEqual([
            { from: 'dbo.Order Items', to: 'dbo.Customers', type: 'one-to-many', label: 'FK_Items_Customers (CustomerId → Id)' },
        ]);
    });

    it('marks a foreign key on a unique column as one-to-one', async () => {
        const base = fakeDb.respond;
        fakeDb.respond = (sql, inputs) => (sql.includes('is_unique') ? [{ isUnique: 1 }] : base(sql, inputs));
        expect((await diagram('mermaid')).relationships[0].type).toBe('one-to-one');
        expect((await diagram('mermaid')).diagramCode).toContain('Customers ||--o| Order_Items');
    });

    it('generates valid Mermaid erDiagram syntax, referenced side first', async () => {
        expect((await diagram('mermaid', true)).diagramCode).toBe(
            [
                'erDiagram',
                '    Customers {',
                '        int Id PK',
                '        nvarchar Full_Name',
                '    }',
                '    Order_Items {',
                '        int Id PK',
                '        int CustomerId',
                '    }',
                '    vTop_10_ {',
                '        money Total "view"',
                '    }',
                '    Customers ||--o{ Order_Items : "FK_Items_Customers (CustomerId → Id)"',
            ].join('\n')
        );
    });

    it('generates PlantUML entities with aliases for names that are not identifiers', async () => {
        expect((await diagram('plantuml', true)).diagramCode).toBe(
            [
                '@startuml',
                'hide circle',
                'skinparam linetype ortho',
                'entity "Customers" as e_Customers {',
                '    * Id : int',
                '    Full Name : nvarchar',
                '}',
                'entity "Order Items" as e_Order_Items {',
                '    * Id : int',
                '    CustomerId : int',
                '}',
                'entity "vTop<10>" as e_vTop_10_ <<VIEW>> {',
                '    Total : money',
                '}',
                'e_Customers ||--o{ e_Order_Items : FK_Items_Customers (CustomerId → Id)',
                '@enduml',
            ].join('\n')
        );
    });

    it('generates Graphviz DOT with escaped HTML labels', async () => {
        const code = (await diagram('dot', true)).diagramCode;
        expect(code).toContain('<TR><TD BGCOLOR="#DDDDDD">vTop&lt;10&gt; (VIEW)</TD></TR>');
        expect(code).toContain('<TR><TD BGCOLOR="#FFD700">Id</TD></TR>');
        expect(code).toContain('    "Order Items" -> "Customers" [label="FK_Items_Customers (CustomerId → Id)\n[1..1] [0..*]"];');
        expect(code.startsWith('digraph ERD {')).toBe(true);
        expect(code.endsWith('}')).toBe(true);
    });

    it('omits views unless requested and reports a missing schema', async () => {
        expect((await diagram('dot')).tables.every((t) => !t.isView)).toBe(true);

        fakeDb.respond = () => [];
        const result = await createEntityRelationshipDiagram('nope');
        expect(result.error?.errorCode).toBe('SCHEMA_NOT_FOUND');
    });
});
