const { planSchema } = require('../../src/schema/plan')

const files = (entries = {}) => ({ read: (file) => entries[file] ?? null })
const plan = (options, entries) => planSchema({ cwd: '/p', ...options }, files(entries))
const codes = (result) => result.diagnostics.map((d) => d.code)

describe('planSchema (cœur pur, sans effet de bord)', () => {
  it('par défaut : db/schema.cds sans namespace, avec un avertissement', () => {
    const result = plan({})
    expect(result.schemaFile).toBe('db/schema.cds')
    expect(result.operations).toEqual([
      { path: 'db/schema.cds', kind: 'create', content: '// Schéma db/schema.cds\n' }
    ])
    expect(codes(result)).toEqual(['NO_NAMESPACE'])
  })

  it('nom → fichier kebab ; --file est prioritaire', () => {
    expect(plan({ name: 'OrderItems' }).schemaFile).toBe('db/order-items.cds')
    expect(plan({ name: 'x', file: 'db/orders/orders.cds' }).schemaFile).toBe(
      'db/orders/orders.cds'
    )
  })

  it('namespace et imports cuid / managed', () => {
    const [op] = plan({ namespace: 'com.acme.orders', withCommonAspects: true }).operations
    expect(op.content).toContain('namespace com.acme.orders;')
    expect(op.content).toContain("using { cuid, managed } from '@sap/cds/common';")
  })

  it.each([
    [{ file: '../evil.cds' }, 'INVALID_FILE'],
    [{ file: '/etc/x.cds' }, 'INVALID_FILE'],
    [{ file: 'db/../x.cds' }, 'INVALID_FILE'],
    [{ file: 'srv/x.cds' }, 'INVALID_FILE'],
    [{ name: '../x' }, 'INVALID_NAME'],
    [{ namespace: 'a b' }, 'INVALID_NAMESPACE'],
    [{ index: '../i.cds' }, 'INVALID_INDEX']
  ])('refuse %j', (options, code) => {
    const result = plan(options)
    expect(codes(result)).toContain(code)
    expect(result.operations).toEqual([])
  })

  it('un fichier existant identique est « unchanged » (idempotence)', () => {
    const first = plan({ namespace: 'a.b', withCommonAspects: true }).operations[0].content
    const again = plan({ namespace: 'a.b', withCommonAspects: true }, { 'db/schema.cds': first })
    expect(again.operations[0]).toMatchObject({ kind: 'unchanged' })
  })

  it('conflit de namespace : erreur, aucune opération', () => {
    const result = plan({ namespace: 'c.d' }, { 'db/schema.cds': 'namespace a.b;\n' })
    expect(codes(result)).toContain('NAMESPACE_CONFLICT')
    expect(result.operations).toEqual([])
  })

  it('n’ajoute jamais un namespace à un fichier peuplé sans --force', () => {
    const existing = 'entity Orders { key ID : UUID; }\n'
    expect(codes(plan({ namespace: 'a.b' }, { 'db/schema.cds': existing }))).toContain(
      'WOULD_RENAME_ENTITIES'
    )
    const forced = plan({ namespace: 'a.b', force: true }, { 'db/schema.cds': existing })
    expect(forced.operations[0].kind).toBe('update')
    expect(forced.operations[0].content).toContain('entity Orders')
  })

  it('refuse un fichier à plusieurs namespaces', () => {
    const existing = 'namespace a;\nnamespace b;\n'
    expect(codes(plan({}, { 'db/schema.cds': existing }))).toContain('AMBIGUOUS_FILE')
  })

  describe('index', () => {
    it('ignoré par défaut sans db/index.cds pour un fichier à la racine de db/', () => {
      expect(plan({ name: 'orders' }).index.file).toBeNull()
    })

    it('mis à jour s’il existe, sans doublon', () => {
      const entries = { 'db/index.cds': "// note\nusing from './schema';\n" }
      expect(plan({ name: 'orders' }, entries).index).toMatchObject({ kind: 'update' })
      const done = { 'db/index.cds': "using from './orders';\n" }
      expect(plan({ name: 'orders' }, done).index).toMatchObject({ kind: 'unchanged' })
    })

    it('créé quand demandé explicitement, ou pour un schéma en sous-dossier', () => {
      const explicit = plan({ name: 'orders', index: 'db/index.cds' })
      expect(explicit.index).toMatchObject({ kind: 'create' })
      expect(plan({ file: 'db/orders/orders.cds' }).index).toMatchObject({
        file: 'db/index.cds',
        chain: true,
        kind: 'create'
      })
    })

    it('--no-update-index ne touche jamais à l’index', () => {
      const entries = { 'db/index.cds': '' }
      expect(plan({ name: 'orders', updateIndex: false }, entries).index.file).toBeNull()
    })
  })
})
