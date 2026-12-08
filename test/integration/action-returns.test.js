const { createProject, removeProject, runCli, write, FEATURE_ARGS } = require('../helpers/project')
const { loadModel } = require('../../src/cds/model')
const { createContext } = require('../../src/context')
const { runAddMcpCapability } = require('../../src/commands/mcpCapability')

/** Seconde entité du schéma, non exposée par CatalogService. */
const ORDERS = `namespace training.catalog;

using { cuid } from '@sap/cds/common';

entity Orders : cuid {
  number : String(10);
}
`

const RETURNS_QUESTION = 'Entité retournée :'

class ScriptedPrompter {
  constructor(answers) {
    this.interactive = true
    this.answers = [...answers]
    this.choices = {}
  }

  next(message, choices) {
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
}

async function projectWithOrders(name) {
  const root = createProject(name)
  write(root, 'db/orders.cds', ORDERS)
  expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)
  expect((await runCli(root, ['add', 'mcp', '--service', 'CatalogService'])).status).toBe(0)
  return root
}

const capability = (...extra) => [
  'add',
  'mcp',
  'capability',
  'ship',
  '--entity',
  'Products',
  ...extra
]

describe('entité retournée — add mcp capability', () => {
  let root
  beforeEach(async () => {
    root = await projectWithOrders('returns-cap')
  })
  afterEach(() => removeProject(root))

  it('retourne une entité exposée par le service', async () => {
    expect((await runCli(root, capability('--returns', 'Products'))).status).toBe(0)
    const action = (await loadModel(root)).definitions['CatalogService.ship']
    expect(action.returns.type).toBe('CatalogService.Products')
  })

  it('expose à la volée une entité existante du schéma pour la retourner', async () => {
    expect((await runCli(root, capability('--returns', 'Orders'))).status).toBe(0)
    const csn = await loadModel(root)
    expect(csn.definitions['CatalogService.ship'].returns.type).toBe('CatalogService.Orders')
    expect(csn.definitions['CatalogService.Orders'].projection).toBeDefined()
  })

  it('accepte --returns none', async () => {
    expect((await runCli(root, capability('--returns', 'none'))).status).toBe(0)
    expect((await loadModel(root)).definitions['CatalogService.ship'].returns).toBeUndefined()
  })

  it('refuse une entité inexistante en listant les entités possibles', async () => {
    const { status, stdout } = await runCli(root, capability('--returns', 'Nope'))
    expect(status).not.toBe(0)
    expect(stdout).toMatch(/Products.*Orders/)
    expect((await loadModel(root)).definitions['CatalogService.ship']).toBeUndefined()
  })

  it('propose en interactif les entités du service, puis du schéma, puis aucun retour', async () => {
    const prompter = new ScriptedPrompter([[], 'Orders', 'Expédie une commande'])
    const ctx = createContext({ interactive: true, entity: 'Products' }, { root, prompter })
    await runAddMcpCapability(ctx, 'ship')
    expect(prompter.choices[RETURNS_QUESTION]).toEqual(['Products', 'Orders', ''])
    const action = (await loadModel(root)).definitions['CatalogService.ship']
    expect(action.returns.type).toBe('CatalogService.Orders')
  })
})

describe('entité de base (paramètres d’entrée) — add mcp capability', () => {
  let root
  beforeEach(async () => {
    root = await projectWithOrders('base-cap')
  })
  afterEach(() => removeProject(root))

  const BASE_QUESTION = 'Entité de base (clé et colonnes en paramètres) :'

  it('demande l’entité de base en interactif, même si le service n’en expose qu’une', async () => {
    const answers = ['Orders', ['number'], 'Orders', 'Expédie une commande']
    const prompter = new ScriptedPrompter(answers)
    const ctx = createContext({ interactive: true }, { root, prompter })
    await runAddMcpCapability(ctx, 'ship')
    expect(prompter.choices[BASE_QUESTION]).toEqual(['Products', 'Orders'])
    expect(prompter.choices['Colonnes de Orders à passer en paramètres :']).toEqual(['number'])
    const csn = await loadModel(root)
    const action = csn.definitions['CatalogService.ship']
    expect(Object.keys(action.params)).toEqual(['ID', 'number'])
    expect(action.params.number).toMatchObject({ type: 'cds.String', length: 10 })
    expect(action.returns.type).toBe('CatalogService.Orders')
  })

  it('expose une seule fois l’entité de base quand elle est aussi retournée', async () => {
    const args = capability('--fields', 'number', '--returns', 'Orders')
    args[args.indexOf('Products')] = 'Orders'
    expect((await runCli(root, args)).status).toBe(0)
    const text = require('node:fs').readFileSync(
      require('node:path').join(root, 'srv/catalog/catalog-service.cds'),
      'utf8'
    )
    expect(text.match(/entity Orders as projection/g)).toHaveLength(1)
  })

  it('refuse une entité de base inexistante en listant les entités possibles', async () => {
    const args = capability()
    args[args.indexOf('Products')] = 'Nope'
    const { status, stdout } = await runCli(root, args)
    expect(status).not.toBe(0)
    expect(stdout).toMatch(/Products, Orders/)
  })
})

describe('entité retournée — add action (liée)', () => {
  let root
  beforeEach(async () => {
    root = await projectWithOrders('returns-action')
  })
  afterEach(() => removeProject(root))

  const action = (...extra) => [
    'add',
    'action',
    'ship',
    '--service',
    'CatalogService',
    '--entity',
    'Products',
    ...extra
  ]

  it('retourne une autre entité existante (exposée à la volée)', async () => {
    expect((await runCli(root, action('--returns', 'Orders'))).status).toBe(0)
    const csn = await loadModel(root)
    const bound = csn.definitions['CatalogService.Products'].actions.ship
    expect(bound.returns.type).toBe('CatalogService.Orders')
  })

  it('garde l’entité de base par défaut', async () => {
    expect((await runCli(root, action())).status).toBe(0)
    const bound = (await loadModel(root)).definitions['CatalogService.Products'].actions.ship
    expect(bound.returns.type).toBe('CatalogService.Products')
  })
})
