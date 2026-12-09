const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createContext } = require('../../src/context')
const { runMigrate } = require('../../src/commands/migrate')
const { BACKUP_DIR } = require('../../src/migrate/entityFolders')
const {
  createProject,
  removeProject,
  runCli,
  read,
  exists,
  write,
  FEATURE_ARGS
} = require('../helpers/project')

const CDX_ROOT = path.join(__dirname, '..', '..')
const JEST_BIN = path.join(CDX_ROOT, 'node_modules', 'jest', 'bin', 'jest.js')
// dépendances d'exécution du code généré (class-transformer) : résolues depuis cdx, sans npm install
const GENERATED_MODULES = path.join(CDX_ROOT, 'node_modules')
const LEGACY_MANIFEST = '{"version":1,"entities":{}}'
const FOLDERS_MANIFEST = '{"version":1,"layout":"entity-folders","entities":{}}'
const manifest = (root) => JSON.parse(read(root, '.cdx/manifest.json'))

function hashAll(root) {
  const hashes = {}
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) visit(full)
      else {
        const content = fs.readFileSync(full)
        hashes[path.relative(root, full)] = crypto
          .createHash('sha256')
          .update(content)
          .digest('hex')
      }
    }
  }
  visit(root)
  return hashes
}

function runJest(root) {
  const args = [
    '--experimental-vm-modules',
    JEST_BIN,
    '--rootDir',
    root,
    '--modulePaths',
    GENERATED_MODULES
  ]
  return spawnSync(process.execPath, args, { encoding: 'utf8' })
}

describe('layout "dossier par entité" (opt-in via le manifeste)', () => {
  let root
  beforeEach(() => {
    root = createProject('folders')
    write(root, '.cdx/manifest.json', FOLDERS_MANIFEST)
  })
  afterEach(() => removeProject(root))

  it('range chaque entité dans src/<Entité>/ avec un sous-dossier par couche', async () => {
    expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)
    const expected = [
      'src/Product/domain/Product.js',
      'src/Product/repositories/ProductRepository.js',
      'src/Product/services/ProductService.js',
      'src/Product/generated/Product.generated.js',
      'src/Product/generated/ProductRepository.generated.js',
      'src/Product/generated/Product.metadata.json',
      'src/Product/tests/Product.test.js',
      'src/Product/tests/ProductService.test.js',
      'src/Product/index.js'
    ]
    expected.forEach((file) => expect(exists(root, file)).toBe(true))
    ;['src/domain', 'src/repositories', 'src/services', 'test/unit'].forEach((dir) =>
      expect(exists(root, dir)).toBe(false)
    )
    expect(manifest(root).layout).toBe('entity-folders')
    expect(manifest(root).entities['training.catalog.Products'].generatedFiles).toContain(
      'src/Product/index.js'
    )
  })

  it('génère un index qui n’exporte que les parties présentes', async () => {
    const args = [
      'add',
      'domain',
      'Product',
      '--entity',
      'Products',
      '--namespace',
      'training.catalog'
    ]
    await runCli(root, args)
    const partial = read(root, 'src/Product/index.js')
    expect(partial).toContain("require('./domain/Product')")
    expect(partial).not.toContain('Repository')
    await runCli(root, FEATURE_ARGS)
    expect(read(root, 'src/Product/index.js')).toMatch(/ProductRepository[\s\S]*ProductService/)
  })

  it('produit un projet dont les tests passent et qui reste synchronisé', async () => {
    await runCli(root, FEATURE_ARGS)
    expect(runJest(root).stderr).toMatch(/Tests:\s+\d+ passed/)
    expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)
  })

  it('un nouveau projet range les classes par type (src/domain, src/services…)', async () => {
    write(root, '.cdx/manifest.json', '')
    fs.rmSync(path.join(root, '.cdx/manifest.json'))
    expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)
    expect(exists(root, 'src/domain/Product.js')).toBe(true)
    expect(exists(root, 'src/Product')).toBe(false)
    expect(manifest(root).layout).toBe('layered')
  })

  it('garde l’ancien layout pour un manifeste existant sans "layout"', async () => {
    write(root, '.cdx/manifest.json', LEGACY_MANIFEST)
    expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)
    expect(exists(root, 'src/domain/Product.js')).toBe(true)
    expect(exists(root, 'src/Product')).toBe(false)
    expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)
  })
})

describe('migrate --to entity-folders', () => {
  const CUSTOM_MARK = '// custom: logique métier à conserver'
  const MIGRATE = ['migrate', '--to', 'entity-folders']
  let root
  beforeEach(async () => {
    root = createProject('migrate-folders')
    write(root, '.cdx/manifest.json', LEGACY_MANIFEST)
    await runCli(root, FEATURE_ARGS)
    write(root, 'src/domain/Product.js', `${read(root, 'src/domain/Product.js')}${CUSTOM_MARK}\n`)
    const report =
      "const ProductService = require('../../src/services/ProductService')\n" +
      "const Product = require('../../src/domain/Product')\n" +
      'module.exports = { ProductService, Product }\n'
    write(root, 'srv/custom/report.js', report)
    const helper = "const Product = require('../domain/Product')\nmodule.exports = { Product }\n"
    write(root, 'src/lib/helper.js', helper)
  })
  afterEach(() => removeProject(root))

  it('--dry-run montre le plan sans rien écrire', async () => {
    const before = hashAll(root)
    const { status, stdout } = await runCli(root, [...MIGRATE, '--dry-run'])
    expect(status).toBe(0)
    expect(stdout).toContain('src/domain/Product.js  ⇒  src/Product/domain/Product.js')
    expect(hashAll(root)).toEqual(before)
  })

  it('déplace les fichiers, réécrit les imports personnalisés et reste synchronisé', async () => {
    const originalDomain = read(root, 'src/domain/Product.js')
    expect((await runCli(root, MIGRATE)).status).toBe(0)

    const domain = read(root, 'src/Product/domain/Product.js')
    expect(domain).toContain(CUSTOM_MARK)
    expect(domain).toContain("require('../generated/Product.generated')")
    const oldDirs = ['src/domain', 'src/repositories', 'src/services', 'src/generated/domain']
    oldDirs.concat('test/unit').forEach((dir) => expect(exists(root, dir)).toBe(false))

    const report = read(root, 'srv/custom/report.js')
    expect(report).toContain("require('../../src/Product/services/ProductService')")
    expect(report).toContain("require('../../src/Product/domain/Product')")
    expect(read(root, 'src/lib/helper.js')).toContain("require('../Product/domain/Product')")
    expect(read(root, 'src/generated/container.generated.js')).toContain(
      '../Product/services/ProductService'
    )
    expect(read(root, `${BACKUP_DIR}/src/domain/Product.js.bak`)).toBe(originalDomain)

    expect(manifest(root).layout).toBe('entity-folders')
    const custom = manifest(root).entities['training.catalog.Products'].customFiles
    expect(custom).toContain('src/Product/domain/Product.js')
    expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)
    expect(runJest(root).stderr).toMatch(/Tests:\s+\d+ passed/)
  })

  it('est idempotent : la seconde exécution ne change rien', async () => {
    await runCli(root, MIGRATE)
    const after = hashAll(root)
    const second = await runCli(root, MIGRATE)
    expect(second.status).toBe(0)
    expect(second.stdout).toContain('Déjà au layout')
    expect(hashAll(root)).toEqual(after)
  })

  it('restaure octet pour octet si la validation échoue', async () => {
    const before = hashAll(root)
    const ctx = createContext({ to: 'entity-folders' }, { root })
    const failing = { validators: [() => 'échec simulé'] }
    await expect(runMigrate(ctx, failing)).rejects.toThrow(/Validation échouée : échec simulé/)
    expect(hashAll(root)).toEqual(before)
  })

  it('refuse un conflit de destination sans rien modifier', async () => {
    write(root, 'src/Product/domain/Product.js', '// déjà là\n')
    const before = hashAll(root)
    const { status, stdout } = await runCli(root, MIGRATE)
    expect(status).not.toBe(0)
    expect(stdout).toContain('Conflit')
    expect(hashAll(root)).toEqual(before)
  })
})
