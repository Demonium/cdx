const { planMcpFile, mcpEndpoint, mcpTarget } = require('../../src/gen/mcpAnnotations')

const catalog = { name: 'CatalogService', file: 'srv/catalog/catalog-service.cds' }

describe('planMcpFile', () => {
  it('crée srv/mcp.cds avec using et annotate', () => {
    const text = planMcpFile(null, [catalog])
    expect(text).toContain("using from './catalog/catalog-service';")
    expect(text).toContain('annotate CatalogService with @mcp;')
  })

  it('écrit un chemin d’endpoint personnalisé', () => {
    const text = planMcpFile(null, [{ ...catalog, mcpPath: 'books' }])
    expect(text).toContain("annotate CatalogService with @mcp: 'books';")
  })

  it('est idempotent et n’ajoute que les services manquants', () => {
    const once = planMcpFile(null, [catalog])
    expect(planMcpFile(once, [catalog])).toBe(once)
    const admin = { name: 'my.ns.AdminService', file: 'srv/admin.cds' }
    const twice = planMcpFile(once, [catalog, admin])
    expect(twice.match(/annotate CatalogService/g)).toHaveLength(1)
    expect(twice).toContain("using from './admin';")
    expect(twice).toContain('annotate my.ns.AdminService with @mcp;')
  })

  it('ajoute @odata quand le service n’a aucun protocole explicite (sinon OData disparaît)', () => {
    const text = planMcpFile(null, [{ ...catalog, keepOdata: true, mcpPath: 'catalog' }])
    expect(text).toContain("annotate CatalogService with @odata @mcp: 'catalog';")
  })

  it('ignore une annotation commentée', () => {
    const existing = '// annotate CatalogService with @mcp;\n'
    expect(planMcpFile(existing, [catalog])).toMatch(/^annotate CatalogService with @mcp;$/m)
  })
})

describe('mcpTarget', () => {
  it('rend explicite le chemin MCP d’un @path absolu (sinon /mcp n’est pas préfixé)', () => {
    const target = mcpTarget({
      name: 'CatalogService',
      file: 'f',
      annotations: { '@path': '/catalog' }
    })
    expect(target).toMatchObject({ mcpPath: 'catalog', keepOdata: true })
  })

  it('laisse CAP dériver le chemin sans @path, et conserve les protocoles explicites', () => {
    const target = mcpTarget({ name: 'CatalogService', file: 'f', annotations: { '@rest': true } })
    expect(target).toMatchObject({ mcpPath: undefined, keepOdata: false })
  })

  it('privilégie --mcp-path', () => {
    const annotations = { '@path': '/catalog' }
    expect(mcpTarget({ name: 'S', file: 'f', annotations }, 'books').mcpPath).toBe('books')
  })

  it('refuse un service piloté par @protocol (où @mcp serait ignoré)', () => {
    const annotations = { '@protocol': ['odata', 'rest'] }
    expect(() => mcpTarget({ name: 'S', file: 'f', annotations })).toThrow(/@protocol/)
  })
})

describe('mcpEndpoint', () => {
  it('dérive /mcp/<service> sans le suffixe Service', () => {
    expect(mcpEndpoint({ name: 'my.ns.CatalogService' })).toBe('/mcp/catalog')
    expect(mcpEndpoint({ name: 'OrderManagementService' })).toBe('/mcp/order-management')
  })

  it('respecte @path puis le chemin @mcp explicite', () => {
    expect(mcpEndpoint({ name: 'CatalogService', path: '/browse' })).toBe('/mcp/browse')
    expect(mcpEndpoint({ name: 'CatalogService', path: '/browse', mcpPath: 'books' })).toBe(
      '/mcp/books'
    )
  })
})
