const { createContext } = require('../../src/context')
const { createPrompter, SilentPrompter } = require('../../src/core/prompter')
const { runEntity } = require('../../src/commands/entity')
const {
  createProject,
  removeProject,
  runCli,
  runBinary,
  read,
  exists,
  write,
  FEATURE_ARGS
} = require('../helpers/project')

/** Prompter scripté : consomme les réponses dans l'ordre des questions posées. */
class ScriptedPrompter {
  constructor(answers) {
    this.interactive = true
    this.answers = [...answers]
    this.asked = []
  }

  next(message) {
    this.asked.push(message)
    if (this.answers.length === 0) throw new Error(`Réponse manquante pour : ${message}`)
    return this.answers.shift()
  }

  async confirm(message) {
    return this.next(message)
  }

  async select(message) {
    return this.next(message)
  }

  async input(message) {
    return this.next(message)
  }

  async checkbox(message, choices) {
    this.choices = choices
    return this.next(message)
  }
}

const ORDERS =
  "namespace training.orders;\n\nusing { cuid } from '@sap/cds/common';\n\nentity Orders : cuid {\n  number : String(10);\n}\n"

describe('questionnaire interactif de generate entity', () => {
  let root
  beforeEach(() => {
    root = createProject('interactive')
  })
  afterEach(() => removeProject(root))

  const context = (answers, opts = {}) => {
    const prompter = new ScriptedPrompter(answers)
    return { prompter, ctx: createContext({ interactive: true, ...opts }, { root, prompter }) }
  }

  it('propose les namespaces, le nom pluralisé, les aspects et les champs', async () => {
    write(root, 'db/orders.cds', ORDERS)
    write(root, 'db/index.cds', "using from './schema';\nusing from './orders';\n")
    const answers = [
      'manual',
      'training.orders',
      'db/orders.cds',
      'Tags',
      true,
      false,
      'label',
      'String',
      '40',
      true,
      '',
      false,
      true
    ]
    const { ctx, prompter } = context(answers)
    const result = await runEntity(ctx, 'tag')
    expect(result).toEqual({ fqn: 'training.orders.Tags', file: 'db/orders.cds' })
    expect(prompter.asked[0]).toContain('Base de la nouvelle entité')
    expect(prompter.asked[1]).toContain('namespace')
    expect(read(root, 'db/orders.cds')).toContain(
      'entity Tags : cuid {\n  label : String(40) not null;'
    )
  })

  it('n’invente jamais de namespace : propose d’en ajouter un', async () => {
    write(root, 'db/schema.cds', 'entity Legacy { key id : Integer; }\n')
    const answers = [
      'manual',
      'add',
      'db/schema.cds',
      'training.legacy',
      'Things',
      true,
      false,
      'name',
      'String',
      '10',
      false,
      '',
      false,
      true
    ]
    const { ctx } = context(answers)
    const result = await runEntity(ctx, 'thing')
    expect(result.fqn).toBe('training.legacy.Things')
    expect(read(root, 'db/schema.cds')).toMatch(/^namespace training\.legacy;/)
  })

  it('permet d’annuler quand aucun namespace n’existe', async () => {
    write(root, 'db/schema.cds', 'entity Legacy { key id : Integer; }\n')
    const { ctx } = context(['manual', 'cancel'])
    await expect(runEntity(ctx, 'thing')).rejects.toThrow('annulée')
  })

  it('refuse un fichier ambigu sauf création d’un fichier dédié', async () => {
    write(root, 'db/schema.cds', 'namespace a;\ncontext C { entity X {} }\n')
    const refused = context(['manual', false], { schema: 'db/schema.cds' })
    await expect(runEntity(refused.ctx, 'thing')).rejects.toThrow('ambigu')
  })

  it('propose un fichier dédié pour un fichier à plusieurs namespaces', async () => {
    write(root, 'db/other.cds', 'namespace a;\ncontext C { entity X {} }\n')
    const answers = ['Things', true, false, 'name', 'String', '10', true, '', false, true]
    const { ctx } = context(
      // la source (manuel) puis la confirmation du fichier dédié viennent avant le nom de l'entité
      ['manual', true, ...answers],
      { schema: 'db/other.cds', namespace: 'a' }
    )
    const result = await runEntity(ctx, 'thing')
    expect(result.file).toBe('db/things.cds')
    expect(read(root, 'db/things.cds')).toContain('namespace a;')
  })
})

describe('cds-service interactif', () => {
  it('propose la liste des entités et expose la sélection', async () => {
    const { runCdsService } = require('../../src/commands/cdsService')
    const root = createProject('cdsservice-interactive')
    try {
      const prompter = new ScriptedPrompter([['training.catalog.Products']])
      const ctx = createContext({ interactive: true, tests: false }, { root, prompter })
      await runCdsService(ctx, 'ShopService')
      expect(prompter.asked[0]).toContain('Entités')
      expect(prompter.choices.map((c) => c.value)).toEqual(['training.catalog.Products'])
      expect(read(root, 'srv/shop/shop-service.cds')).toContain('entity Products')
    } finally {
      removeProject(root)
    }
  })
})

describe('prompter', () => {
  it('le mode non interactif utilise les défauts ou échoue', async () => {
    const silent = new SilentPrompter()
    expect(await silent.confirm('ok ?', true)).toBe(true)
    expect(await new SilentPrompter({ yes: true }).confirm('ok ?', false)).toBe(true)
    expect(await silent.select('x', [], 'defaut')).toBe('defaut')
    await expect(silent.select('x', [])).rejects.toThrow('non interactif')
    await expect(silent.input('x')).rejects.toThrow('non interactif')
    await expect(silent.checkbox('x', [])).rejects.toThrow('non interactif')
    expect(createPrompter({ interactive: false }).interactive).toBe(false)
    expect(createPrompter({ interactive: true }).interactive).toBe(true)
  })
})

describe('générations partielles', () => {
  let root
  beforeAll(async () => {
    root = createProject('parts')
    await runCli(root, ['init'])
  })
  afterAll(() => removeProject(root))

  it('domain / repository / service / handler', async () => {
    expect((await runCli(root, ['g', 'domain', 'Product', '--entity', 'Products'])).status).toBe(0)
    expect(exists(root, 'src/domain/Product.js')).toBe(true)
    expect(exists(root, 'src/services/ProductService.js')).toBe(false)

    expect((await runCli(root, ['g', 'repository', 'Product'])).status).toBe(0)
    expect(exists(root, 'src/repositories/ProductRepository.js')).toBe(true)

    expect((await runCli(root, ['g', 'service', 'Product', '--no-tests'])).status).toBe(0)
    expect(exists(root, 'src/services/ProductService.js')).toBe(true)
    expect(exists(root, 'test/unit/ProductService.test.js')).toBe(false)

    const handler = [
      'g',
      'handler',
      'Product',
      '--service',
      'CatalogService',
      '--service-path',
      'srv/catalog'
    ]
    expect((await runCli(root, [...handler, '--actions', 'decreaseStock'])).status).toBe(0)
    expect(read(root, 'srv/catalog/catalog-service.js')).toContain('decreaseStock')
  })

  it('échoue proprement pour une entité inconnue ou une option manquante', async () => {
    const unknown = await runCli(root, ['g', 'service', 'Ghost'])
    expect(unknown.status).not.toBe(0)
    expect(unknown.stdout).toContain('introuvable')
  })

  it('--force réécrit un fichier personnalisé avec sauvegarde', async () => {
    write(root, 'src/repositories/ProductRepository.js', '// modifié à la main\n')
    expect((await runCli(root, ['g', 'repository', 'Product'])).status).toBe(0)
    expect(read(root, 'src/repositories/ProductRepository.js')).toContain('modifié à la main')
    expect((await runCli(root, ['g', 'repository', 'Product', '--force'])).status).toBe(0)
    expect(read(root, 'src/repositories/ProductRepository.js.bak')).toContain('modifié à la main')
  })
})

describe('binaire cdx', () => {
  it('répond à --help et --version et traite init --dry-run', () => {
    const root = createProject('binary')
    try {
      expect(runBinary(root, ['--help']).stdout).toContain('Scaffolding SAP CAP')
      expect(runBinary(root, ['--version']).stdout).toMatch(/\d+\.\d+\.\d+/)
      expect(runBinary(root, ['init', '--dry-run']).status).toBe(0)
      expect(exists(root, 'src')).toBe(false)
    } finally {
      removeProject(root)
    }
  })
})
