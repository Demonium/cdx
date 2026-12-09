const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { compileCds } = require('../../src/core/cdsRunner')
const {
  createProject,
  removeProject,
  runCli,
  read,
  exists,
  write,
  FEATURE_ARGS
} = require('../helpers/project')

const JEST_BIN = path.join(__dirname, '..', '..', 'node_modules', 'jest', 'bin', 'jest.js')

function snapshot(root) {
  const files = {}
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else files[path.relative(root, full)] = fs.readFileSync(full, 'utf8')
    }
  }
  walk(root)
  return files
}

describe('cdx init', () => {
  let root
  beforeEach(async () => {
    root = createProject('init')
  })
  afterEach(async () => removeProject(root))

  it('crée l’ossature puis ne touche à rien à la seconde exécution', async () => {
    expect((await runCli(root, ['init'])).status).toBe(0)
    const expected = [
      'src/errors/BusinessError.js',
      'src/adapters/CapErrorAdapter.js',
      'src/container.js',
      'src/adapters/.gitkeep',
      'test/integration/.gitkeep'
    ]
    expected.forEach((file) => expect(exists(root, file)).toBe(true))
    // un dossier par type de classe, pas de dossier par entité
    expect(exists(root, 'src/Product')).toBe(false)
    expect(JSON.parse(read(root, '.cdx/manifest.json')).layout).toBe('layered')
    const before = snapshot(root)
    expect((await runCli(root, ['init'])).status).toBe(0)
    expect(snapshot(root)).toEqual(before)
  })

  it('--dry-run n’écrit rien', async () => {
    const before = snapshot(root)
    const result = await runCli(root, ['init', '--dry-run'])
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('--dry-run')
    expect(snapshot(root)).toEqual(before)
  })

  it('refuse un dossier qui n’est pas un projet CAP et indique cdx init <projet>', async () => {
    fs.rmSync(path.join(root, 'srv'), { recursive: true })
    const result = await runCli(root, ['init'])
    expect(result.status).not.toBe(0)
    expect(result.stdout).toContain('cdx init <projet>')
  })
})

describe('cdx generate feature', () => {
  let root
  beforeAll(async () => {
    root = createProject('feature')
    expect((await runCli(root, ['init'])).status).toBe(0)
    expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)
  })
  afterAll(async () => removeProject(root))

  it('génère tous les fichiers attendus et un modèle compilable', async () => {
    const expected = [
      'src/domain/Product.js',
      'src/repositories/ProductRepository.js',
      'src/services/ProductService.js',
      'src/generated/domain/Product.generated.js',
      'src/generated/repositories/ProductRepository.generated.js',
      'src/generated/metadata/Product.metadata.json',
      'test/unit/Product.test.js',
      'test/unit/ProductService.test.js',
      'srv/catalog/catalog-service.cds',
      'srv/catalog/catalog-service.js',
      '.cdx/manifest.json'
    ]
    expected.forEach((file) => expect(exists(root, file)).toBe(true))
    expect(read(root, 'srv/index.cds')).toContain("using from './catalog';")
    expect(read(root, 'src/generated/container.generated.js')).toContain('productService')
    expect(compileCds(root)).toMatchObject({ ok: true })
  })

  it('le handler étend ApplicationService et appelle super.init()', async () => {
    const handler = read(root, 'srv/catalog/catalog-service.js')
    expect(handler).toContain('extends cds.ApplicationService')
    expect(handler).toContain('return super.init()')
    expect(handler).toContain('async function decreaseStockProductHandler')
  })

  it('est idempotent : une deuxième génération ne change rien', async () => {
    const before = snapshot(root)
    expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)
    expect(snapshot(root)).toEqual(before)
  })

  it('--dry-run n’écrit rien', async () => {
    const before = snapshot(root)
    const result = await runCli(root, [...FEATURE_ARGS, '--dry-run', '--actions', 'archive'])
    expect(result.status).toBe(0)
    expect(snapshot(root)).toEqual(before)
  })

  it('les tests unitaires générés passent', async () => {
    // class-transformer (code généré) est résolu depuis cdx, sans npm install du projet de test
    const modulePaths = path.join(__dirname, '..', '..', 'node_modules')
    const args = [
      '--experimental-vm-modules',
      JEST_BIN,
      '--rootDir',
      root,
      '--modulePaths',
      modulePaths
    ]
    const result = spawnSync(process.execPath, args, { encoding: 'utf8' })
    expect(result.stderr).toMatch(/Tests:\s+\d+ passed/)
    expect(result.status).toBe(0)
  })

  it('sync all --check confirme la synchronisation', async () => {
    expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)
  })

  it('refuse un nom malveillant', async () => {
    expect((await runCli(root, ['generate', 'feature', '../evil'])).status).not.toBe(0)
  })

  it('doctor valide le projet généré', async () => {
    const result = await runCli(root, ['doctor'])
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Modèle CDS compilable')
  })
})

describe('cdx generate feature avec création d’entité', () => {
  let root
  beforeAll(async () => {
    root = createProject('feature-new')
  })
  afterAll(async () => removeProject(root))

  it('crée l’entité manquante (--yes) dans un autre namespace', async () => {
    const orders =
      "namespace training.orders;\n\nusing { cuid } from '@sap/cds/common';\n\nentity Orders : cuid {\n  number : String(10);\n}\n"
    write(root, 'db/orders.cds', orders)
    write(root, 'db/index.cds', "using from './schema';\nusing from './orders';\n")
    const result = await runCli(root, [
      'generate',
      'feature',
      'Item',
      '--namespace',
      'training.orders',
      '--schema',
      'db/orders.cds',
      '--service',
      'OrderService',
      '--service-path',
      'srv/orders',
      '--actions',
      'decreaseStock',
      '--yes'
    ])
    expect(result.status).toBe(0)
    expect(read(root, 'db/orders.cds')).toContain('entity Items : cuid, managed')
    expect(read(root, 'srv/orders/order-service.cds')).toContain("@path: '/orders'")
    expect(compileCds(root)).toMatchObject({ ok: true })
  })
})
