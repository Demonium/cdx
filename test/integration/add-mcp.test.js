const { createProject, removeProject, runCli, exists, read, write } = require('../helpers/project')
const { loadModel } = require('../../src/cds/model')

/** Annotations de protocole réellement vues par CAP (CSN compilé). */
async function protocolsOf(root, service) {
  const def = (await loadModel(root)).definitions[service]
  return { odata: def['@odata'], rest: def['@rest'], mcp: def['@mcp'] }
}

const CATALOG = `using { training.catalog as catalog } from '../../db/schema';

@path: '/catalog'
service CatalogService {
  entity Products as projection on catalog.Products;
}
`

function projectWithCatalog(name) {
  const root = createProject(name)
  write(root, 'srv/catalog/catalog-service.cds', CATALOG)
  write(root, 'srv/index.cds', "using from './catalog/catalog-service';\n")
  return root
}

describe('cdx add mcp — services existants', () => {
  let root
  beforeEach(() => {
    root = projectWithCatalog('mcp')
  })
  afterEach(() => removeProject(root))

  it('annote le service, branche l’index et ajoute @cap-js/mcp', async () => {
    const { status, stdout } = await runCli(root, ['add', 'mcp', '--service', 'CatalogService'])
    expect(status).toBe(0)
    expect(read(root, 'srv/mcp.cds')).toContain(
      "annotate CatalogService with @odata @mcp: 'catalog';"
    )
    // OData conservé (CAP ne sert plus que les protocoles annotés) et /mcp/catalog, pas /catalog
    expect(await protocolsOf(root, 'CatalogService')).toEqual({
      odata: true,
      rest: undefined,
      mcp: 'catalog'
    })
    expect(read(root, 'srv/index.cds')).toContain("using from './mcp';")
    expect(JSON.parse(read(root, 'package.json')).dependencies['@cap-js/mcp']).toMatch(/^\^1\./)
    expect(stdout).toContain('/mcp/catalog')
  })

  it('annote tous les services non annotés avec --yes', async () => {
    const { status } = await runCli(root, ['add', 'mcp', '--yes'])
    expect(status).toBe(0)
    expect(read(root, 'srv/mcp.cds')).toContain(
      "annotate CatalogService with @odata @mcp: 'catalog';"
    )
  })

  it('n’ajoute pas @odata à un service aux protocoles explicites', async () => {
    write(root, 'srv/catalog/catalog-service.cds', CATALOG.replace('@path', '@rest @path'))
    const { status } = await runCli(root, ['add', 'mcp', '--service', 'CatalogService'])
    expect(status).toBe(0)
    expect(await protocolsOf(root, 'CatalogService')).toEqual({
      odata: undefined,
      rest: true,
      mcp: 'catalog'
    })
  })

  it('refuse un service piloté par @protocol sans rien écrire', async () => {
    const withProtocol = CATALOG.replace('@path', "@protocol: ['odata', 'rest'] @path")
    write(root, 'srv/catalog/catalog-service.cds', withProtocol)
    const { status } = await runCli(root, ['add', 'mcp', '--service', 'CatalogService'])
    expect(status).not.toBe(0)
    expect(exists(root, 'srv/mcp.cds')).toBe(false)
  })

  it('est idempotent', async () => {
    await runCli(root, ['add', 'mcp', '--service', 'CatalogService'])
    const before = read(root, 'srv/mcp.cds')
    const { status, stdout } = await runCli(root, ['add', 'mcp', '--yes'])
    expect(status).toBe(0)
    expect(read(root, 'srv/mcp.cds')).toBe(before)
    expect(stdout).toContain('déjà exposé')
  })

  it('n’écrit rien en --dry-run', async () => {
    const { status } = await runCli(root, [
      'add',
      'mcp',
      '--service',
      'CatalogService',
      '--dry-run'
    ])
    expect(status).toBe(0)
    expect(exists(root, 'srv/mcp.cds')).toBe(false)
  })

  it('échoue sur un service inconnu sans rien écrire', async () => {
    const { status } = await runCli(root, ['add', 'mcp', '--service', 'Nope'])
    expect(status).not.toBe(0)
    expect(exists(root, 'srv/mcp.cds')).toBe(false)
  })

  it('refuse --mcp-path avec plusieurs services', async () => {
    write(root, 'srv/admin.cds', 'service AdminService {}\n')
    write(root, 'srv/index.cds', "using from './catalog/catalog-service';\nusing from './admin';\n")
    const args = ['add', 'mcp', '--service', 'CatalogService,AdminService', '--mcp-path', 'x']
    const { status } = await runCli(root, args)
    expect(status).not.toBe(0)
  })
})

describe('cdx add mcp <Nom> — service dédié', () => {
  let root
  beforeEach(() => {
    root = createProject('mcp-new')
  })
  afterEach(() => removeProject(root))

  it('crée un service de projections exposé en MCP', async () => {
    const args = ['add', 'mcp', 'AgentService', '--entities', 'Products', '--mcp-path', 'agent']
    const { status, stdout } = await runCli(root, args)
    expect(status).toBe(0)
    expect(read(root, 'srv/agent/agent-service.cds')).toMatch(
      /service AgentService[\s\S]*entity Products as projection on catalog\.Products/
    )
    expect(read(root, 'srv/mcp.cds')).toContain("annotate AgentService with @odata @mcp: 'agent';")
    expect(await protocolsOf(root, 'AgentService')).toMatchObject({ odata: true, mcp: 'agent' })
    expect(exists(root, 'src/Product')).toBe(false)
    expect(stdout).toContain('/mcp/agent')
  })

  it('exige --entities en mode non interactif', async () => {
    const { status } = await runCli(root, ['add', 'mcp', 'AgentService'])
    expect(status).not.toBe(0)
    expect(exists(root, 'srv/mcp.cds')).toBe(false)
  })
})
