const {
  createProject,
  removeProject,
  runCli,
  read,
  write,
  hashTree,
  FEATURE_ARGS
} = require('../helpers/project')
const { loadModel } = require('../../src/cds/model')
const { createContext } = require('../../src/context')
const { runAddMcpCapability } = require('../../src/commands/mcpCapability')

/** Prompter scripté : renvoie les réponses dans l'ordre et mémorise les choix proposés. */
class ScriptedPrompter {
  constructor(answers) {
    this.interactive = true
    this.answers = [...answers]
    this.asked = []
    this.choices = {}
  }

  next(message, choices) {
    this.asked.push(message)
    if (choices) this.choices[message] = choices.map((c) => c.value)
    if (this.answers.length === 0) throw new Error(`Réponse manquante pour : ${message}`)
    return this.answers.shift()
  }

  async select(message, choices) {
    return this.next(message, choices)
  }

  async checkbox(message, choices) {
    return this.next(message, choices)
  }

  async input(message) {
    return this.next(message)
  }

  async confirm(message) {
    return this.next(message)
  }
}

const COLUMNS_QUESTION = 'Colonnes de Products à passer en paramètres :'

const HANDLER = 'srv/catalog/catalog-service.js'
const CAPABILITY = [
  'add',
  'mcp',
  'capability',
  'restock',
  '--params',
  'quantity:Integer',
  '--description',
  'Réapprovisionne un produit (quantité > 0)'
]

const ADMIN = `using { training.catalog as catalog } from '../../db/schema';

@path: '/admin'
service AdminService {
  entity Products as projection on catalog.Products;
}
`

/** Projet avec la feature Product (CatalogService) exposée en MCP. */
async function mcpProject(name) {
  const root = createProject(name)
  expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)
  expect((await runCli(root, ['add', 'mcp', '--service', 'CatalogService'])).status).toBe(0)
  return root
}

describe('cdx add mcp capability', () => {
  let root
  beforeEach(async () => {
    root = await mcpProject('mcp-cap')
  })
  afterEach(() => removeProject(root))

  it('ajoute une action non liée (visible en MCP) avec clé, paramètres et description', async () => {
    const { status, stdout } = await runCli(root, CAPABILITY)
    expect(status).toBe(0)
    const action = (await loadModel(root)).definitions['CatalogService.restock']
    expect(action.kind).toBe('action')
    expect(action['@description']).toBe('Réapprovisionne un produit (quantité > 0)')
    expect(action.params.ID).toMatchObject({ type: 'cds.UUID', notNull: true })
    expect(action.params.quantity.type).toBe('cds.Integer')
    expect(action.returns.type).toBe('CatalogService.Products')
    expect(stdout).toContain('CatalogService.restock')
  })

  it('génère le handler non lié et la méthode du service applicatif', async () => {
    await runCli(root, CAPABILITY)
    const handler = read(root, HANDLER)
    expect(handler).toMatch(/this\.on\(\s*'restock',\s*async function/)
    expect(handler).toContain('productService.restock(request.data.ID, request.data.quantity)')
    expect(read(root, 'src/services/ProductService.js')).toMatch(/async restock\(/)
  })

  it('refuse une capacité déjà déclarée dans le service', async () => {
    await runCli(root, CAPABILITY)
    const { status, stdout } = await runCli(root, CAPABILITY)
    expect(status).not.toBe(0)
    expect(stdout).toContain('existe déjà')
  })

  it('active per_action_tool sur demande', async () => {
    await runCli(root, [...CAPABILITY, '--per-action-tool'])
    expect(JSON.parse(read(root, 'package.json')).cds.mcp.per_action_tool).toBe(true)
  })

  it('n’écrit rien en --dry-run', async () => {
    const before = hashTree(root)
    expect((await runCli(root, [...CAPABILITY, '--dry-run'])).status).toBe(0)
    expect(hashTree(root)).toEqual(before)
  })

  it('refuse un paramètre non scalaire', async () => {
    const args = ['add', 'mcp', 'capability', 'restock', '--params', 'items:Association']
    expect((await runCli(root, args)).status).not.toBe(0)
  })
})

describe('cdx add mcp capability — paramètres issus des colonnes', () => {
  let root
  beforeEach(async () => {
    root = await mcpProject('mcp-cap-fields')
  })
  afterEach(() => removeProject(root))

  const base = ['add', 'mcp', 'capability', 'reprice', '--entity', 'Products']

  it('type les paramètres comme les colonnes choisies (longueur, précision, obligatoire)', async () => {
    const { status } = await runCli(root, [...base, '--fields', 'name,price,description'])
    expect(status).toBe(0)
    const { params } = (await loadModel(root)).definitions['CatalogService.reprice']
    expect(Object.keys(params)).toEqual(['ID', 'name', 'price', 'description'])
    expect(params.name).toMatchObject({ type: 'cds.String', length: 100, notNull: true })
    expect(params.price).toMatchObject({ type: 'cds.Decimal', precision: 9, scale: 2 })
    expect(params.description.notNull).toBeUndefined()
    expect(read(root, HANDLER)).toMatch(
      /productService\.reprice\(\s*request\.data\.ID,\s*request\.data\.name,\s*request\.data\.price,\s*request\.data\.description\s*\)/
    )
  })

  it('combine colonnes et paramètres libres', async () => {
    const args = [...base, '--fields', 'stock', '--params', 'reason:String(100)']
    expect((await runCli(root, args)).status).toBe(0)
    const { params } = (await loadModel(root)).definitions['CatalogService.reprice']
    expect(Object.keys(params)).toEqual(['ID', 'stock', 'reason'])
  })

  it.each([
    ['inconnue', 'nope', 'Colonnes disponibles'],
    ['clé', 'ID', 'clé'],
    ['gérée par CAP', 'createdAt', 'Colonnes disponibles']
  ])('refuse une colonne %s sans rien écrire', async (_label, field, message) => {
    const { status, stdout } = await runCli(root, [...base, '--fields', field])
    expect(status).not.toBe(0)
    expect(stdout).toContain(message)
    expect((await loadModel(root)).definitions['CatalogService.reprice']).toBeUndefined()
  })

  it('refuse un paramètre libre qui double une colonne', async () => {
    const args = [...base, '--fields', 'stock', '--params', 'stock:Integer']
    expect((await runCli(root, args)).status).not.toBe(0)
  })

  it('propose en interactif les colonnes éligibles, l’entité retournée, puis la description', async () => {
    const prompter = new ScriptedPrompter([['name', 'price'], 'Products', 'Change le prix'])
    const ctx = createContext({ interactive: true, entity: 'Products' }, { root, prompter })
    await runAddMcpCapability(ctx, 'reprice')
    expect(prompter.choices[COLUMNS_QUESTION]).toEqual([
      'code',
      'name',
      'description',
      'price',
      'stock',
      'active'
    ])
    const action = (await loadModel(root)).definitions['CatalogService.reprice']
    expect(Object.keys(action.params)).toEqual(['ID', 'name', 'price'])
    expect(action['@description']).toBe('Change le prix')
  })
})

describe('cdx add mcp capability — recherche', () => {
  let root
  beforeEach(async () => {
    root = await mcpProject('mcp-cap-search')
  })
  afterEach(() => removeProject(root))

  const base = ['add', 'mcp', 'capability', 'findProducts', '--entity', 'Products', '--search']

  it('déclare des critères facultatifs, clé comprise, et retourne une liste', async () => {
    const { status } = await runCli(root, [...base, '--fields', 'ID,name'])
    expect(status).toBe(0)
    const action = (await loadModel(root)).definitions['CatalogService.findProducts']
    expect(Object.keys(action.params)).toEqual(['ID', 'name'])
    expect(action.params.name.notNull).toBeUndefined()
    expect(action.returns.items.type).toBe('CatalogService.Products')
    expect(read(root, HANDLER)).toMatch(/name: request\.data\.name/)
    expect(read(root, 'src/services/ProductService.js')).toContain('findBy(filled)')
    expect(read(root, 'src/generated/repositories/ProductRepository.generated.js')).toContain(
      'findBy(criteria, limit = 100)'
    )
  })

  it.each([
    ['sans colonne', []],
    ['avec --params', ['--fields', 'name', '--params', 'x:Integer']]
  ])('refuse une recherche %s sans rien écrire', async (_label, extra) => {
    const before = hashTree(root)
    expect((await runCli(root, [...base, ...extra])).status).not.toBe(0)
    expect(hashTree(root)).toEqual(before)
  })
})

describe('cdx add mcp capability — choix du service MCP', () => {
  let root
  beforeEach(async () => {
    root = await mcpProject('mcp-cap-multi')
    write(root, 'srv/admin/admin-service.cds', ADMIN)
    write(root, 'srv/admin/index.cds', "using from './admin-service';\n")
    write(root, 'srv/index.cds', `${read(root, 'srv/index.cds')}using from './admin';\n`)
    expect((await runCli(root, ['add', 'mcp', '--service', 'AdminService'])).status).toBe(0)
  })
  afterEach(() => removeProject(root))

  it('exige --service en mode non interactif quand plusieurs services sont exposés', async () => {
    const { status, stdout } = await runCli(root, CAPABILITY)
    expect(status).not.toBe(0)
    expect(stdout).toContain('Service MCP cible')
  })

  it('ajoute la capacité au service choisi uniquement', async () => {
    const { status } = await runCli(root, [...CAPABILITY, '--service', 'AdminService'])
    expect(status).toBe(0)
    const csn = await loadModel(root)
    expect(csn.definitions['AdminService.restock']).toBeDefined()
    expect(csn.definitions['CatalogService.restock']).toBeUndefined()
  })

  it('refuse un service qui n’est pas exposé en MCP', async () => {
    const other =
      "using { training.catalog as c } from '../db/schema';\n" +
      'service OtherService { entity Products as projection on c.Products; }\n'
    write(root, 'srv/other.cds', other)
    write(root, 'srv/index.cds', `${read(root, 'srv/index.cds')}using from './other';\n`)
    const { status, stdout } = await runCli(root, [...CAPABILITY, '--service', 'OtherService'])
    expect(status).not.toBe(0)
    expect(stdout).toContain('cdx add mcp')
  })
})

describe('cdx add mcp capability — prérequis', () => {
  let root
  beforeEach(() => {
    root = createProject('mcp-cap-none')
  })
  afterEach(() => removeProject(root))

  it('indique de lancer "cdx add mcp" quand aucun service n’est exposé', async () => {
    const { status, stdout } = await runCli(root, CAPABILITY)
    expect(status).not.toBe(0)
    expect(stdout).toContain('cdx add mcp')
  })
})
