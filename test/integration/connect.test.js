const fs = require('node:fs')
const path = require('node:path')
const { createProject, removeProject, runCli, read, exists, write } = require('../helpers/project')
const { startGateway, USER, PASSWORD, CLIENT } = require('../helpers/sapGateway')
const { createContext } = require('../../src/context')
const { runConnectImport } = require('../../src/commands/connect')
const { compileCds } = require('../../src/core/cdsRunner')

const PASSWORD_ENV = 'CDX_SAP_S4D_PASSWORD'
const IMPORT_TIMEOUT = 120000

/** Prompter scripté : l'autocomplétion est appelée avec un filtre pour vérifier son tri. */
class ScriptedPrompter {
  constructor({ filter, pick }) {
    this.interactive = true
    this.filter = filter
    this.pick = pick
  }

  async autocomplete(message, source) {
    this.filtered = (await source(this.filter)).map((choice) => choice.value)
    this.all = (await source('')).map((choice) => choice.value)
    return this.pick
  }

  async checkbox(message, choices) {
    this.entityChoices = choices.map((choice) => choice.value)
    return this.entityChoices
  }
}

/** Tout le texte du projet (hors node_modules) : le mot de passe ne doit apparaître nulle part. */
function projectText(root) {
  const chunks = []
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) visit(full)
      else chunks.push(fs.readFileSync(full, 'utf8'))
    }
  }
  visit(root)
  return chunks.join('\n')
}

const addSystem = (root, url) =>
  runCli(root, ['connect', 'add', 'S4D', '--url', url, '--client', CLIENT, '--user', USER])

describe('cdx connect add / list', () => {
  let root
  beforeEach(() => {
    root = createProject('connect-add')
  })
  afterEach(() => removeProject(root))

  it('enregistre le système dans .cdx/systems.json, sans aucun mot de passe', async () => {
    const { status } = await addSystem(root, 'https://s4d.example.com:44300/')
    expect(status).toBe(0)
    const systems = JSON.parse(read(root, '.cdx/systems.json'))
    expect(systems.systems.S4D).toEqual({
      url: 'https://s4d.example.com:44300',
      client: CLIENT,
      user: USER,
      passwordEnv: PASSWORD_ENV
    })
  })

  it.each([
    ['une URL http hors localhost', ['--url', 'http://s4d.example.com', '--client', '100']],
    ['un mandant invalide', ['--url', 'https://s4d.example.com', '--client', '1a0']],
    [
      'une variable de mot de passe invalide',
      ['--url', 'https://s4d.example.com', '--password-env', 'x-y']
    ]
  ])('refuse %s', async (_label, args) => {
    const { status } = await runCli(root, ['connect', 'add', 'S4D', ...args])
    expect(status).not.toBe(0)
    expect(exists(root, '.cdx/systems.json')).toBe(false)
  })

  it('liste les systèmes enregistrés', async () => {
    await addSystem(root, 'https://s4d.example.com')
    const { status, stdout } = await runCli(root, ['connect', 'list'])
    expect(status).toBe(0)
    expect(stdout).toContain('S4D')
    expect(stdout).toContain('https://s4d.example.com')
    expect(stdout).toContain(PASSWORD_ENV)
  })
})

describe('cdx connect import', () => {
  let root
  let gateway
  beforeAll(async () => {
    gateway = await startGateway()
  })
  afterAll(() => gateway.close())
  beforeEach(async () => {
    root = createProject('connect-import')
    process.env[PASSWORD_ENV] = PASSWORD
    expect((await addSystem(root, gateway.url)).status).toBe(0)
  })
  afterEach(() => {
    delete process.env[PASSWORD_ENV]
    removeProject(root)
  })

  it(
    'importe un service OData V2 choisi par --service et complète cds.requires',
    async () => {
      const { status, stdout } = await runCli(root, [
        'connect',
        'import',
        '--service',
        'ZSALES_SRV'
      ])
      expect(status).toBe(0)
      expect(exists(root, 'srv/external/ZSALES_SRV.edmx')).toBe(true)
      const requires = JSON.parse(read(root, 'package.json')).cds.requires.ZSALES_SRV
      expect(requires.kind).toBe('odata-v2')
      expect(requires['[development]'].credentials).toEqual({
        url: `${gateway.url}/sap/opu/odata/sap/ZSALES_SRV`,
        authentication: 'BasicAuthentication',
        username: USER
      })
      expect(stdout).toContain(PASSWORD_ENV)
      expect(projectText(root)).not.toContain(PASSWORD)
    },
    IMPORT_TIMEOUT
  )

  it(
    'génère domaine, repository et service applicatif branchés sur le service SAP distant',
    async () => {
      const { status } = await runCli(root, ['connect', 'import', '--service', 'ZSALES_SRV'])
      expect(status).toBe(0)
      // couches de l'architecture, comme pour une entité locale
      for (const file of [
        'src/domain/Order.js',
        'src/repositories/OrderRepository.js',
        'test/unit/OrderService.test.js'
      ])
        expect(exists(root, file)).toBe(true)
      expect(read(root, 'src/generated/repositories/OrderRepository.generated.js')).toContain(
        'runQuery(query)'
      )
      expect(read(root, 'src/services/OrderService.js')).toContain('async queryOrders(query)')
      // le container injecte le service distant à la place de db
      const container = read(root, 'src/generated/container.generated.js')
      expect(container).toContain("const remoteZsalesSrv = await cds.connect.to('ZSALES_SRV')")
      expect(container).toContain('new OrderRepository(remoteZsalesSrv)')
      // exposition : projection + handler READ via le service applicatif
      const cds = read(root, 'srv/zsales-srv/zsales-srv-service.cds')
      expect(cds).toContain('service ZsalesSrvService {')
      expect(cds).toContain('entity Orders as projection on ZSALES_SRV.Orders;')
      const handler = read(root, 'srv/zsales-srv/zsales-srv-service.js')
      expect(handler).toContain('orderService.queryOrders(request.query)')
      expect(read(root, 'srv/index.cds')).toContain("using from './zsales-srv';")
      // entité distante : ni CSV de données, ni .bak de fichiers créés dans la même exécution
      expect(exists(root, 'db/data/ZSALES_SRV-Orders.csv')).toBe(false)
      expect(exists(root, 'src/services/OrderService.js.bak')).toBe(false)
      const manifest = JSON.parse(read(root, '.cdx/manifest.json'))
      expect(manifest.entities['ZSALES_SRV.Orders'].remote).toBe('ZSALES_SRV')
      expect(compileCds(root).ok).toBe(true)
      // sync conserve le branchement distant
      expect((await runCli(root, ['sync', 'all'])).status).toBe(0)
      expect(read(root, 'src/generated/container.generated.js')).toContain(
        'new OrderRepository(remoteZsalesSrv)'
      )
    },
    IMPORT_TIMEOUT
  )

  it(
    'reflète les associations OData : navigations dans le repository et le service',
    async () => {
      const { status } = await runCli(root, ['connect', 'import', '--service', 'ZSALES_SRV'])
      expect(status).toBe(0)
      const repository = read(root, 'src/generated/repositories/OrderRepository.generated.js')
      expect(repository).toContain('findByIdWith(id, association)')
      expect(repository).toContain("expand: ['*']")
      expect(repository).toContain('async findItems(id)')
      // to-many → tableau d'instances de la classe cible, importée
      const orders = read(root, 'src/services/OrderService.js')
      expect(orders).toContain("require('../domain/OrderItem')")
      expect(orders).toContain('rows.map((row) => new OrderItem(row))')
      // to-one → instance ou null
      const items = read(root, 'src/services/OrderItemService.js')
      expect(items).toContain('async getOrderItemOrder(id)')
      expect(items).toContain('row ? new Order(row) : null')
      // navigation SAP (keys: []) : pas de fausse clé étrangère to_Order_OrderID
      expect(read(root, 'src/generated/domain/OrderItem.generated.js')).not.toContain('to_Order_')
      expect(compileCds(root).ok).toBe(true)
    },
    IMPORT_TIMEOUT
  )

  it(
    'cible non générée (--entities) : navigation sans classe de domaine',
    async () => {
      const args = ['connect', 'import', '--service', 'ZSALES_SRV', '--entities', 'Orders']
      expect((await runCli(root, args)).status).toBe(0)
      const orders = read(root, 'src/services/OrderService.js')
      expect(orders).toContain('async getOrderItems(id)')
      expect(orders).not.toContain('OrderItem/domain')
    },
    IMPORT_TIMEOUT
  )

  it(
    'génère la variante TypeScript dans un projet préparé pour TypeScript',
    async () => {
      const pkg = JSON.parse(read(root, 'package.json'))
      write(
        root,
        'package.json',
        JSON.stringify({ ...pkg, devDependencies: { typescript: '^7.0.0' } }, null, 2)
      )
      write(root, 'tsconfig.json', '{"compilerOptions":{"strict":true,"module":"NodeNext"}}')
      const { status } = await runCli(root, ['connect', 'import', '--service', 'ZSALES_SRV'])
      expect(status).toBe(0)
      expect(read(root, 'src/generated/container.generated.ts')).toContain(
        "const remoteZsalesSrv = await cds.connect.to('ZSALES_SRV')"
      )
      expect(read(root, 'src/generated/repositories/OrderRepository.generated.ts')).toContain(
        'runQuery(query: unknown): Promise<unknown>'
      )
      expect(read(root, 'srv/zsales-srv/zsales-srv-service.ts')).toContain(
        'async function readOrdersHandler(request: Request)'
      )
      expect(exists(root, 'srv/zsales-srv/zsales-srv-service.js')).toBe(false)
    },
    IMPORT_TIMEOUT
  )

  it(
    'délègue les écritures demandées par --crud au service applicatif',
    async () => {
      const args = ['connect', 'import', '--service', 'ZSALES_SRV', '--crud', 'create']
      expect((await runCli(root, args)).status).toBe(0)
      const handler = read(root, 'srv/zsales-srv/zsales-srv-service.js')
      expect(handler).toContain("this.on('CREATE', Orders")
      expect(handler).not.toContain("this.on('DELETE', Orders")
    },
    IMPORT_TIMEOUT
  )

  it(
    'respecte --no-consumer et --consumer <Nom>',
    async () => {
      const base = ['connect', 'import', '--service', 'ZSALES_SRV']
      expect((await runCli(root, [...base, '--no-consumer'])).status).toBe(0)
      expect(exists(root, 'srv/zsales-srv')).toBe(false)
      const named = await runCli(root, [...base, '--consumer', 'SalesService', '--force'])
      expect(named.status).toBe(0)
      expect(read(root, 'srv/sales/sales-service.cds')).toContain('service SalesService {')
    },
    IMPORT_TIMEOUT
  )

  it(
    'sync retrouve les entités distantes d’un modèle importé en .cds',
    async () => {
      const args = ['connect', 'import', '--service', 'ZSALES_SRV', '--as', 'cds']
      expect((await runCli(root, args)).status).toBe(0)
      const sync = await runCli(root, ['sync', 'all'])
      expect(sync.status).toBe(0)
      expect(sync.stdout).not.toContain('a disparu')
    },
    IMPORT_TIMEOUT
  )

  it(
    'refuse une entité absente du service distant',
    async () => {
      const args = ['connect', 'import', '--service', 'ZSALES_SRV', '--entities', 'Nope']
      const { status, stdout } = await runCli(root, args)
      expect(status).not.toBe(0)
      expect(stdout).toContain('Nope')
    },
    IMPORT_TIMEOUT
  )

  it(
    'importe un service OData V4 du catalogue V4',
    async () => {
      const { status } = await runCli(root, [
        'connect',
        'import',
        'S4D',
        '--service',
        'ZUI_TRAVEL_O4'
      ])
      expect(status).toBe(0)
      const requires = JSON.parse(read(root, 'package.json')).cds.requires.ZUI_TRAVEL_O4
      expect(requires.kind).toBe('odata')
      expect(requires['[development]'].credentials.url).toBe(
        `${gateway.url}/sap/opu/odata4/sap/zui_travel/srvd/sap/zui_travel_o4/0001`
      )
    },
    IMPORT_TIMEOUT
  )

  it(
    'propose une liste filtrable (V2 et V4 fusionnés) puis importe le service choisi',
    async () => {
      const prompter = new ScriptedPrompter({ filter: 'stock', pick: 'v2:ZSTOCK_SRV' })
      const ctx = createContext({}, { root, prompter })
      await runConnectImport(ctx)
      expect(prompter.filtered).toEqual(['v2:ZSTOCK_SRV'])
      expect(prompter.all).toEqual(['v2:ZSALES_SRV', 'v2:ZSTOCK_SRV', 'v4:ZUI_TRAVEL_O4'])
      expect(exists(root, 'srv/external/ZSTOCK_SRV.edmx')).toBe(true)
      expect(prompter.entityChoices.length).toBeGreaterThan(0)
    },
    IMPORT_TIMEOUT
  )

  it('n’importe rien en --dry-run et affiche la commande cds import prévue', async () => {
    const args = ['connect', 'import', '--service', 'ZSALES_SRV', '--dry-run']
    const { status, stdout } = await runCli(root, args)
    expect(status).toBe(0)
    expect(stdout).toContain('cds import')
    expect(exists(root, 'srv/external')).toBe(false)
  })

  it('signale un mauvais mot de passe en nommant la variable, sans rien importer', async () => {
    process.env[PASSWORD_ENV] = 'wrong'
    const { status, stdout } = await runCli(root, ['connect', 'import', '--service', 'ZSALES_SRV'])
    expect(status).not.toBe(0)
    expect(stdout).toContain('401')
    expect(stdout).toContain(PASSWORD_ENV)
    expect(exists(root, 'srv/external')).toBe(false)
  })

  it('exige la variable de mot de passe en mode non interactif', async () => {
    delete process.env[PASSWORD_ENV]
    const { status, stdout } = await runCli(root, ['connect', 'import', '--service', 'ZSALES_SRV'])
    expect(status).not.toBe(0)
    expect(stdout).toContain(PASSWORD_ENV)
  })

  it(
    'accepte un extrait du nom quand un seul service correspond',
    async () => {
      const args = ['connect', 'import', '--service', 'stock', '--no-consumer']
      const { status, stdout } = await runCli(root, args)
      expect(status).toBe(0)
      expect(stdout).toContain('"stock" → ZSTOCK_SRV')
      expect(exists(root, 'srv/external/ZSTOCK_SRV.csn')).toBe(true)
    },
    IMPORT_TIMEOUT
  )

  it('liste les candidats quand plusieurs services correspondent (non interactif)', async () => {
    const { status, stdout } = await runCli(root, ['connect', 'import', '--service', '_srv'])
    expect(status).not.toBe(0)
    expect(stdout).toContain('2 services')
    expect(stdout).toContain('ZSALES_SRV')
    expect(stdout).toContain('ZSTOCK_SRV')
    expect(exists(root, 'srv/external')).toBe(false)
  })

  it(
    'ouvre la liste filtrable restreinte aux candidats en interactif',
    async () => {
      const prompter = new ScriptedPrompter({ filter: '', pick: 'v2:ZSALES_SRV' })
      const ctx = createContext({ service: '_srv', consumer: false }, { root, prompter })
      await runConnectImport(ctx)
      expect(prompter.all).toEqual(['v2:ZSALES_SRV', 'v2:ZSTOCK_SRV'])
      expect(exists(root, 'srv/external/ZSALES_SRV.csn')).toBe(true)
    },
    IMPORT_TIMEOUT
  )

  it('refuse un service absent des catalogues', async () => {
    const { status, stdout } = await runCli(root, ['connect', 'import', '--service', 'NOPE'])
    expect(status).not.toBe(0)
    expect(stdout).toContain('NOPE')
  })
})

describe('cdx connect import — système sans catalogue V4', () => {
  let root
  let gateway
  beforeAll(async () => {
    gateway = await startGateway({ v4: false })
  })
  afterAll(() => gateway.close())
  afterEach(() => {
    delete process.env[PASSWORD_ENV]
    removeProject(root)
  })

  it(
    'continue avec le catalogue V2 et signale l’absence du V4',
    async () => {
      root = createProject('connect-v2')
      process.env[PASSWORD_ENV] = PASSWORD
      await addSystem(root, gateway.url)
      const { status, stdout } = await runCli(root, [
        'connect',
        'import',
        '--service',
        'ZSALES_SRV'
      ])
      expect(status).toBe(0)
      expect(stdout).toMatch(/catalogue OData V4 indisponible/)
    },
    IMPORT_TIMEOUT
  )
})

describe('cdx connect import — prérequis', () => {
  let root
  beforeEach(() => {
    root = createProject('connect-none')
  })
  afterEach(() => removeProject(root))

  it('indique "cdx connect add" quand aucun système n’est enregistré', async () => {
    const { status, stdout } = await runCli(root, ['connect', 'import'])
    expect(status).not.toBe(0)
    expect(stdout).toContain('cdx connect add')
  })
})
