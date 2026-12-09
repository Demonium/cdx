const { createContext } = require('../../src/context')
const { createPrompter, SilentPrompter } = require('../../src/core/prompter')
const { runEntity } = require('../../src/commands/entity')
const { runWatch } = require('../../src/commands/watch')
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

  it('domain / repository / service / handler / action / from-entity', async () => {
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

    const action = [
      'g',
      'action',
      'increaseStock',
      '--entity',
      'Product',
      '--service',
      'CatalogService'
    ]
    expect((await runCli(root, action)).status).toBe(0)
    expect(read(root, 'srv/catalog/catalog-service.cds')).toContain('action increaseStock')
    expect(
      (await runCli(root, ['g', 'from-entity', 'training.catalog.Products', '--repository'])).status
    ).toBe(0)
    expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)
  })

  it('échoue proprement pour une entité inconnue ou une option manquante', async () => {
    const unknown = await runCli(root, ['g', 'service', 'Ghost'])
    expect(unknown.status).not.toBe(0)
    expect(unknown.stdout).toContain('introuvable')
    expect((await runCli(root, ['g', 'action', 'x', '--service', 'Ghost'])).status).not.toBe(0)
    expect((await runCli(root, ['g', 'from-entity', 'not valid'])).status).not.toBe(0)
  })

  it('--force réécrit un fichier personnalisé avec sauvegarde', async () => {
    write(root, 'src/repositories/ProductRepository.js', '// modifié à la main\n')
    expect((await runCli(root, ['g', 'repository', 'Product'])).status).toBe(0)
    expect(read(root, 'src/repositories/ProductRepository.js')).toContain('modifié à la main')
    expect((await runCli(root, ['g', 'repository', 'Product', '--force'])).status).toBe(0)
    expect(read(root, 'src/repositories/ProductRepository.js.bak')).toContain('modifié à la main')
  })
})

describe('sync --watch', () => {
  it('resynchronise les entités modifiées', async () => {
    const root = createProject('watch')
    try {
      await runCli(root, ['init'])
      await runCli(root, FEATURE_ARGS)
      const ctx = createContext({ numericStrategy: 'preserve' }, { root })
      const stop = runWatch(ctx)
      const schema = read(root, 'db/schema.cds')
      write(
        root,
        'db/schema.cds',
        schema.replace(
          'active      : Boolean default true;',
          "active      : Boolean default true;\n  currency    : String(3) default 'EUR';"
        )
      )
      const deadline = Date.now() + 30000
      let updated = false
      while (!updated && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 500))
        updated = read(root, 'src/generated/domain/Product.generated.js').includes('currency')
      }
      stop()
      expect(updated).toBe(true)
    } finally {
      removeProject(root)
    }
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

describe('generate action (service + entité précis)', () => {
  it('ajoute une action paramétrée au .cds, au handler et au code src, avec tests', async () => {
    const { compileCds } = require('../../src/core/cdsRunner')
    const root = createProject('action')
    try {
      await runCli(root, ['init'])
      expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)
      const args = [
        'g',
        'action',
        'archive',
        '--service',
        'CatalogService',
        '--entity',
        'Products',
        '--params',
        'reason:String(100):required,notify:Boolean'
      ]
      const result = await runCli(root, args)
      expect(result.status).toBe(0)
      expect(read(root, 'srv/catalog/catalog-service.cds')).toContain(
        'action archive(reason : String(100), notify : Boolean) returns Products;'
      )
      const handler = read(root, 'srv/catalog/catalog-service.js')
      expect(handler).toContain('request.data.reason')
      expect(read(root, 'src/domain/Product.js')).toContain('archive(_reason, _notify)')
      expect(read(root, 'src/services/ProductService.js')).toContain(
        'async archive(id, reason, notify)'
      )
      expect(read(root, 'test/unit/Product.test.js')).toContain('action archive :')
      expect(read(root, 'test/unit/ProductService.test.js')).toContain(
        "service.archive(key, 'reason-1', true)"
      )
      expect(compileCds(root)).toMatchObject({ ok: true })
      expect((await runCli(root, args)).status).toBe(0)
      expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)

      const { spawnSync } = require('node:child_process')
      const jest = require('node:path').join(
        __dirname,
        '..',
        '..',
        'node_modules',
        'jest',
        'bin',
        'jest.js'
      )
      const run = spawnSync(
        process.execPath,
        ['--experimental-vm-modules', jest, '--rootDir', root],
        { encoding: 'utf8' }
      )
      expect(run.stderr).toMatch(/Tests:\s+\d+ passed/)
      expect(run.status).toBe(0)
    } finally {
      removeProject(root)
    }
  })

  it('refuse une entité non exposée par le service et un paramètre non scalaire', async () => {
    const root = createProject('action-bad')
    try {
      await runCli(root, ['init'])
      await runCli(root, FEATURE_ARGS)
      const base = ['g', 'action', 'x', '--service', 'CatalogService']
      expect((await runCli(root, [...base, '--entity', 'Ghosts'])).status).not.toBe(0)
      expect(
        (await runCli(root, [...base, '--params', 'p:Association(training.catalog.Products)']))
          .status
      ).not.toBe(0)
    } finally {
      removeProject(root)
    }
  })
})

describe('aucune perte avec --force', () => {
  it('conserve actions du domaine, du service applicatif, du handler et du .cds', async () => {
    const root = createProject('noloss')
    try {
      await runCli(root, ['init'])
      await runCli(root, ['g', 'cds-service', 'ShopService', '--entities', 'Products'])
      await runCli(root, ['g', 'action', 'archive', '--service', 'ShopService'])
      await runCli(root, ['g', 'action', 'publish', '--service', 'ShopService'])
      const files = [
        'src/domain/Product.js',
        'src/services/ProductService.js',
        'srv/shop/shop-service.js',
        'srv/shop/shop-service.cds'
      ]
      for (const flags of [['--force'], []]) {
        await runCli(root, ['g', 'action', 'review', '--service', 'ShopService', ...flags])
        await runCli(root, ['g', 'cds-service', 'ShopService', '--entities', 'Products', ...flags])
        for (const file of files) {
          const text = read(root, file)
          for (const action of ['archive', 'publish', 'review']) expect(text).toContain(action)
        }
      }
    } finally {
      removeProject(root)
    }
  })
})

describe('generate crud', () => {
  it('--override génère handlers, service, validate() et tests ; --default ne génère aucun handler', async () => {
    const { spawnSync } = require('node:child_process')
    const path = require('node:path')
    const root = createProject('crud')
    try {
      await runCli(root, ['init'])
      await runCli(root, ['g', 'cds-service', 'ShopService', '--entities', 'Products'])
      const standard = await runCli(root, [
        'g',
        'crud',
        '--service',
        'ShopService',
        '--entity',
        'Products',
        '--default'
      ])
      expect(standard.status).toBe(0)
      expect(read(root, 'srv/shop/shop-service.js')).not.toContain("this.on('CREATE'")
      const cds = read(root, 'srv/shop/shop-service.cds')
      expect(cds).toContain('annotate ShopService.Products with @Capabilities: {')
      expect(cds).toContain('Insertable: true')
      expect(
        (
          await runCli(root, [
            'g',
            'crud',
            '--service',
            'ShopService',
            '--entity',
            'Products',
            '--default'
          ])
        ).status
      ).toBe(0)
      expect(read(root, 'srv/shop/shop-service.cds').split('@Capabilities')).toHaveLength(2)

      const args = ['g', 'crud', '--service', 'ShopService', '--entity', 'Products', '--override']
      expect((await runCli(root, args)).status).toBe(0)
      const handler = read(root, 'srv/shop/shop-service.js')
      for (const event of ['CREATE', 'UPDATE', 'DELETE'])
        expect(handler).toContain(`this.on('${event}', Products`)
      const service = read(root, 'src/services/ProductService.js')
      for (const method of ['createProduct', 'updateProduct', 'deleteProduct'])
        expect(service).toContain(`async ${method}(`)
      expect(read(root, 'src/domain/Product.js')).toContain('validate() {}')
      expect(read(root, 'test/unit/ProductService.test.js')).toContain('crud :')

      const snapshot = [handler, service, read(root, 'test/unit/ProductService.test.js')]
      expect((await runCli(root, args)).status).toBe(0)
      expect([
        read(root, 'srv/shop/shop-service.js'),
        read(root, 'src/services/ProductService.js'),
        read(root, 'test/unit/ProductService.test.js')
      ]).toEqual(snapshot)

      const jest = path.join(__dirname, '..', '..', 'node_modules', 'jest', 'bin', 'jest.js')
      const run = spawnSync(
        process.execPath,
        ['--experimental-vm-modules', jest, '--rootDir', root],
        { encoding: 'utf8' }
      )
      expect(run.stderr).toMatch(/Tests:\s+\d+ passed/)
      expect(run.status).toBe(0)
    } finally {
      removeProject(root)
    }
  })

  it('refuse des options incohérentes', async () => {
    const root = createProject('crud-bad')
    try {
      await runCli(root, ['init'])
      await runCli(root, ['g', 'cds-service', 'ShopService', '--entities', 'Products'])
      const base = ['g', 'crud', '--service', 'ShopService', '--entity', 'Products']
      expect((await runCli(root, [...base, '--default', '--override'])).status).not.toBe(0)
      expect((await runCli(root, [...base, '--override', '--operations', 'read'])).status).not.toBe(
        0
      )
      expect((await runCli(root, [...base])).status).not.toBe(0)
    } finally {
      removeProject(root)
    }
  })
})

describe('generate crud --restrict', () => {
  it('ajoute puis remplace le bloc @restrict, compile, et valide le format', async () => {
    const { compileCds } = require('../../src/core/cdsRunner')
    const root = createProject('restrict')
    try {
      await runCli(root, ['init'])
      await runCli(root, ['g', 'cds-service', 'ShopService', '--entities', 'Products'])
      const base = ['g', 'crud', '--service', 'ShopService', '--entity', 'Products', '--default']

      const first = await runCli(root, [
        ...base,
        '--restrict',
        'READ=authenticated-user',
        '--restrict',
        'CREATE,UPDATE,DELETE=admin,manager'
      ])
      expect(first.status).toBe(0)
      const cds = read(root, 'srv/shop/shop-service.cds')
      expect(cds).toContain('annotate ShopService.Products with @restrict: [')
      expect(cds).toContain("{ grant: ['READ'], to: ['authenticated-user'] }")
      expect(cds).toContain("{ grant: ['CREATE', 'UPDATE', 'DELETE'], to: ['admin', 'manager'] }")
      expect(compileCds(root)).toMatchObject({ ok: true })

      const again = await runCli(root, [...base, '--restrict', '*=viewer'])
      expect(again.status).toBe(0)
      const replaced = read(root, 'srv/shop/shop-service.cds')
      expect(replaced.split('@restrict')).toHaveLength(2)
      expect(replaced).toContain(
        "{ grant: ['READ', 'CREATE', 'UPDATE', 'DELETE'], to: ['viewer'] }"
      )
      expect(replaced).not.toContain('manager')
      expect(replaced.split('@Capabilities')).toHaveLength(2)
      expect(compileCds(root)).toMatchObject({ ok: true })

      expect((await runCli(root, [...base, '--restrict', 'FLY=admin'])).status).not.toBe(0)
      expect((await runCli(root, [...base, '--restrict', 'READ'])).status).not.toBe(0)
      expect((await runCli(root, [...base, '--restrict', 'READ=bad role!'])).status).not.toBe(0)
    } finally {
      removeProject(root)
    }
  })

  it('sans valeur, applique authenticated-user à tout le CRUD, aussi avec --override', async () => {
    const root = createProject('restrict-default')
    try {
      await runCli(root, ['init'])
      await runCli(root, ['g', 'cds-service', 'ShopService', '--entities', 'Products'])
      const result = await runCli(root, [
        'g',
        'crud',
        '--service',
        'ShopService',
        '--entity',
        'Products',
        '--override',
        '--restrict'
      ])
      expect(result.status).toBe(0)
      expect(read(root, 'srv/shop/shop-service.cds')).toContain(
        "{ grant: ['READ', 'CREATE', 'UPDATE', 'DELETE'], to: ['authenticated-user'] }"
      )
      expect(read(root, 'srv/shop/shop-service.js')).toContain("this.on('CREATE', Products")
    } finally {
      removeProject(root)
    }
  })
})

describe('generate crud --restrict : xs-security.json', () => {
  it('crée un scope et un role-template simple par rôle, sans toucher à l’existant', async () => {
    const root = createProject('xs')
    try {
      await runCli(root, ['init'])
      await runCli(root, ['g', 'cds-service', 'ShopService', '--entities', 'Products'])
      const base = ['g', 'crud', '--service', 'ShopService', '--entity', 'Products', '--default']

      const first = await runCli(root, [
        ...base,
        '--restrict',
        'READ=authenticated-user',
        '--restrict',
        'CREATE,UPDATE,DELETE=admin,manager'
      ])
      expect(first.status).toBe(0)
      const xs = JSON.parse(read(root, 'xs-security.json'))
      expect(xs.xsappname).toBe('fixture-cap')
      expect(xs.scopes.map((s) => s.name)).toEqual(['$XSAPPNAME.admin', '$XSAPPNAME.manager'])
      expect(xs['role-templates'].map((t) => t.name)).toEqual(['admin', 'manager'])
      expect(xs['role-templates'][0]['scope-references']).toEqual(['$XSAPPNAME.admin'])

      write(
        root,
        'xs-security.json',
        JSON.stringify({ ...xs, 'oauth2-configuration': { 'token-validity': 600 } })
      )
      expect((await runCli(root, [...base, '--restrict', 'READ=viewer,admin'])).status).toBe(0)
      const updated = JSON.parse(read(root, 'xs-security.json'))
      expect(updated.scopes.map((s) => s.name)).toEqual([
        '$XSAPPNAME.admin',
        '$XSAPPNAME.manager',
        '$XSAPPNAME.viewer'
      ])
      expect(updated['oauth2-configuration']).toEqual({ 'token-validity': 600 })
      expect(updated['role-templates']).toHaveLength(3)

      write(root, 'xs-security.json', '{ pas du json')
      expect((await runCli(root, [...base, '--restrict', 'READ=ops'])).status).not.toBe(0)
    } finally {
      removeProject(root)
    }
  })

  it('ne crée rien pour les rôles pseudo ni avec --no-xs-security', async () => {
    const root = createProject('xs-none')
    try {
      await runCli(root, ['init'])
      await runCli(root, ['g', 'cds-service', 'ShopService', '--entities', 'Products'])
      const base = ['g', 'crud', '--service', 'ShopService', '--entity', 'Products', '--default']
      expect((await runCli(root, [...base, '--restrict'])).status).toBe(0)
      expect(exists(root, 'xs-security.json')).toBe(false)
      expect(
        (await runCli(root, [...base, '--restrict', 'READ=admin', '--no-xs-security'])).status
      ).toBe(0)
      expect(exists(root, 'xs-security.json')).toBe(false)
    } finally {
      removeProject(root)
    }
  })
})

describe('generate action --restrict', () => {
  it('ajoute @requires à l’action, le remplace à la relance et met à jour xs-security.json', async () => {
    const { compileCds } = require('../../src/core/cdsRunner')
    const root = createProject('action-restrict')
    try {
      await runCli(root, ['init'])
      await runCli(root, ['g', 'cds-service', 'ShopService', '--entities', 'Products'])
      const base = ['g', 'action', 'archive', '--service', 'ShopService', '--entity', 'Products']

      expect((await runCli(root, [...base, '--restrict', 'admin,manager'])).status).toBe(0)
      let cds = read(root, 'srv/shop/shop-service.cds')
      expect(cds).toContain('annotate ShopService.Products actions {')
      expect(cds).toContain("archive @(requires: ['admin', 'manager']);")
      expect(compileCds(root)).toMatchObject({ ok: true })
      let xs = JSON.parse(read(root, 'xs-security.json'))
      expect(xs['role-templates'].map((t) => t.name)).toEqual(['admin', 'manager'])

      expect((await runCli(root, [...base, '--restrict', 'auditor'])).status).toBe(0)
      cds = read(root, 'srv/shop/shop-service.cds')
      expect(cds.split('archive @(requires').length).toBe(2)
      expect(cds).toContain("archive @(requires: ['auditor']);")
      expect(cds).not.toContain('manager')
      xs = JSON.parse(read(root, 'xs-security.json'))
      expect(xs.scopes.map((s) => s.name)).toContain('$XSAPPNAME.auditor')
      expect(xs.scopes).toHaveLength(3)

      expect((await runCli(root, [...base, '--restrict', 'bad role!'])).status).not.toBe(0)
      expect(compileCds(root)).toMatchObject({ ok: true })
    } finally {
      removeProject(root)
    }
  })

  it('--restrict sans valeur = authenticated-user (aucun rôle XSUAA), --no-xs-security respecté', async () => {
    const root = createProject('action-restrict-bare')
    try {
      await runCli(root, ['init'])
      await runCli(root, ['g', 'cds-service', 'ShopService', '--entities', 'Products'])
      const base = ['g', 'action', 'archive', '--service', 'ShopService', '--entity', 'Products']
      expect((await runCli(root, [...base, '--restrict'])).status).toBe(0)
      expect(read(root, 'srv/shop/shop-service.cds')).toContain(
        "archive @(requires: ['authenticated-user']);"
      )
      expect(exists(root, 'xs-security.json')).toBe(false)
      expect((await runCli(root, [...base, '--restrict', 'ops', '--no-xs-security'])).status).toBe(
        0
      )
      expect(exists(root, 'xs-security.json')).toBe(false)
    } finally {
      removeProject(root)
    }
  })
})
