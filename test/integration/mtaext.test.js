const fs = require('node:fs')
const path = require('node:path')
const YAML = require('yaml')
const out = require('../../src/core/logger')
const { createContext } = require('../../src/context')
const { runEnvAdd } = require('../../src/commands/env')
const { syncEnvironment, removeEnvironment } = require('../../src/env/mta/sync')
const { checkEnvironment } = require('../../src/env/mta/check')
const { snapshotProject } = require('../../src/env/snapshot')
const { createProject, removeProject, read, exists, write } = require('../helpers/project')
const { createFakeCds } = require('../helpers/envFake')

const MTA_YAML = `_schema-version: 3.3.0
ID: bookshop
version: 1.0.0
modules:
  - name: bookshop-srv
    type: nodejs
    path: gen/srv
    requires:
      - name: bookshop-db
  - name: bookshop-db-deployer
    type: hdb
    path: gen/db
resources:
  - name: bookshop-db
    type: com.sap.xs.hdi-container
    parameters:
      service: hana
      service-plan: hdi-shared
  - name: bookshop-auth
    type: org.cloudfoundry.managed-service
    parameters:
      service: xsuaa
      service-plan: application
`
const QUA = { profile: 'qua', type: 'test', db: 'hana', auth: 'xsuaa', mtaext: 'mta-qua.mtaext' }

let root
let logs
beforeEach(() => {
  root = createProject('mtaext')
  logs = []
  out.setSink((text) => logs.push(text))
  write(root, 'mta.yaml', MTA_YAML)
})
afterEach(() => {
  out.setSink((text) => process.stdout.write(text))
  removeProject(root)
})

const ctxOf = (opts) =>
  createContext({ interactive: false, skipBuild: true, yes: true, ...opts }, { root })
const addEnv = (opts, run = createFakeCds(root).run) => runEnvAdd(ctxOf(opts), { run })
const manifest = () => JSON.parse(read(root, '.cdx/manifest.json'))
const tree = () => [...snapshotProject(root).files.entries()].map(([f, c]) => [f, c.toString()])
const parsed = (file) => YAML.parse(read(root, file))

describe('env add → .mtaext', () => {
  it('crée l’extension, l’enregistre au manifeste et affiche le résumé', async () => {
    await addEnv(QUA)
    expect(parsed('mta-qua.mtaext')).toMatchObject({
      ID: 'bookshop-qua',
      extends: 'bookshop',
      '_schema-version': '3.3.0'
    })
    expect(manifest().environments.qua).toMatchObject({
      mtaext: 'mta-qua.mtaext',
      extends: 'bookshop',
      modules: ['bookshop-srv', 'bookshop-db-deployer'],
      resources: ['bookshop-db', 'bookshop-auth']
    })
    const text = logs.join('')
    expect(text).toContain('mta-qua.mtaext')
    expect(text).toContain('hana (hdi-shared), xsuaa (application)')
    expect(text).toContain('mbt build -e mta-qua.mtaext')
    expect(text).toContain('cf deploy mta_archives/bookshop_1.0.0.mtar -e mta-qua.mtaext')
  })

  it('applique la convention de nommage par défaut', async () => {
    await addEnv({ profile: 'development', db: 'sqlite', auth: 'mocked' })
    await addEnv({ profile: 'hybrid', type: 'hybrid', db: 'hana', auth: 'xsuaa' })
    await addEnv({ profile: 'production', db: 'hana', auth: 'xsuaa' })
    const mapping = Object.entries(manifest().environments).map(([p, e]) => [p, e.mtaext])
    expect(mapping).toEqual([
      ['development', 'envs/mta-dev.mtaext'],
      ['hybrid', 'envs/mta-hybrid.mtaext'],
      ['production', 'envs/mta-prod.mtaext']
    ])
    expect(parsed('envs/mta-prod.mtaext').modules[0].parameters).toMatchObject({ instances: 2 })
  })

  it('range les extensions dans envs/ et affiche ce chemin dans les commandes', async () => {
    await addEnv({ profile: 'qua', type: 'test', db: 'hana', auth: 'xsuaa' })
    expect(exists(root, 'envs/mta-qua.mtaext')).toBe(true)
    expect(exists(root, 'mta-qua.mtaext')).toBe(false)
    expect(logs.join('')).toContain(
      'cf deploy mta_archives/bookshop_1.0.0.mtar -e envs/mta-qua.mtaext'
    )
  })

  it('est idempotent : une seconde exécution ne change rien', async () => {
    await addEnv(QUA)
    const before = tree()
    await addEnv(QUA)
    expect(tree()).toEqual(before)
    const modules = parsed('mta-qua.mtaext').modules
    expect(modules.filter((m) => m.name === 'bookshop-srv')).toHaveLength(1)
  })

  it('préserve les commentaires et surcharges modifiés à la main', async () => {
    await addEnv(QUA)
    const edited = read(root, 'mta-qua.mtaext').replace('memory: 512M', 'memory: 768M # validé ops')
    write(root, 'mta-qua.mtaext', edited)
    await addEnv(QUA)
    expect(read(root, 'mta-qua.mtaext')).toContain('memory: 768M # validé ops')
  })

  it('--dry-run n’écrit rien', async () => {
    const before = tree()
    await addEnv({ ...QUA, dryRun: true })
    expect(tree()).toEqual(before)
    expect(logs.join('')).toContain('Extension MTA : mta-qua.mtaext')
  })

  it('refuse un secret avant toute modification', async () => {
    const before = tree()
    await expect(addEnv({ ...QUA, param: ['db_password=abc'] })).rejects.toThrow(/aucun secret/)
    expect(tree()).toEqual(before)
  })

  it('restaure tout si l’extension existante est incohérente avec mta.yaml', async () => {
    write(root, 'mta-qua.mtaext', '_schema-version: 3.3.0\nID: x\nextends: autre\n')
    const before = tree()
    await expect(addEnv(QUA)).rejects.toThrow(/extends "autre"/)
    expect(tree()).toEqual(before)
  })
})

describe('mta.yaml absent', () => {
  beforeEach(() => fs.rmSync(path.join(root, 'mta.yaml')))

  it('avertit sans créer d’extension quand rien n’est demandé explicitement', async () => {
    await addEnv({ profile: 'qua', type: 'test', db: 'hana', auth: 'xsuaa' })
    expect(exists(root, 'mta-qua.mtaext')).toBe(false)
    expect(logs.join('')).toContain('.mtaext non créé')
  })

  it('refuse un --mtaext explicite sans rien modifier', async () => {
    const before = tree()
    await expect(addEnv(QUA)).rejects.toThrow(/mta\.yaml absent/)
    expect(tree()).toEqual(before)
  })

  it('--create-mta passe par "cds add mta" puis crée l’extension', async () => {
    const fake = createFakeCds(root)
    const run = (args) => {
      if (args[0] === 'add' && args[1] === 'mta') write(root, 'mta.yaml', MTA_YAML)
      return fake.run(args)
    }
    await addEnv({ ...QUA, createMta: true }, run)
    expect(fake.calls).toContainEqual(['add', 'mta'])
    expect(exists(root, 'mta-qua.mtaext')).toBe(true)
  })
})

describe('sync, doctor et remove environment', () => {
  beforeEach(() => addEnv(QUA))

  it('sync ajoute un nouveau module de mta.yaml puis devient un no-op', async () => {
    const extra = '  - name: bookshop-app\n    type: approuter.nodejs\n    path: app\n'
    write(root, 'mta.yaml', MTA_YAML.replace('resources:', `${extra}resources:`))
    await expect(syncEnvironment(ctxOf({ check: true }), 'qua')).rejects.toThrow(/désynchronisé/)
    await syncEnvironment(ctxOf({}), 'qua')
    expect(parsed('mta-qua.mtaext').modules.map((m) => m.name)).toContain('bookshop-app')
    const before = tree()
    await syncEnvironment(ctxOf({}), 'qua')
    expect(tree()).toEqual(before)
    const check = syncEnvironment(ctxOf({ check: true }), 'qua')
    await expect(check).resolves.toEqual({ changed: false })
  })

  it('sync refuse un environnement inconnu', async () => {
    await expect(syncEnvironment(ctxOf({}), 'inconnu')).rejects.toThrow(/inconnu du manifeste/)
  })

  it('doctor --environment valide le fichier, détecte une dérive et un secret', async () => {
    expect((await checkEnvironment(root, 'qua')).every((c) => c.ok)).toBe(true)
    const broken = read(root, 'mta-qua.mtaext').replace('extends: bookshop', 'extends: autre')
    write(root, 'mta-qua.mtaext', `${broken}client_secret: abc\n`)
    const problems = (await checkEnvironment(root, 'qua')).filter((c) => !c.ok).map((c) => c.label)
    expect(problems.join('\n')).toMatch(/extends "autre"/)
    expect(problems.join('\n')).toMatch(/secret possible/)
    expect((await checkEnvironment(root, 'absent'))[0].ok).toBe(false)
  })

  it('remove environment retire le fichier (avec .bak) et l’entrée du manifeste', async () => {
    await removeEnvironment(ctxOf({}), 'qua')
    expect(exists(root, 'mta-qua.mtaext')).toBe(false)
    expect(exists(root, 'mta-qua.mtaext.bak')).toBe(true)
    expect(manifest().environments.qua).toBeUndefined()
  })
})
