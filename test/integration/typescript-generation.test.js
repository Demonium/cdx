const { resolveLanguage } = require('../../src/gen/language')
const { withJsExtensions } = require('../../src/core/esm')
const {
  createProject,
  removeProject,
  runCli,
  read,
  exists,
  write,
  hashTree,
  FEATURE_ARGS
} = require('../helpers/project')

const TS_PACKAGE = (extra = {}) =>
  JSON.stringify({
    name: 'fixture-ts',
    version: '1.0.0',
    dependencies: { '@sap/cds': '*' },
    devDependencies: { typescript: '^7.0.0' },
    ...extra
  })
const TSCONFIG = '{"compilerOptions":{"strict":true,"module":"NodeNext"}}'
const ADD_FEATURE = ['add', ...FEATURE_ARGS.slice(1)]
const manifest = (root) => JSON.parse(read(root, '.cdx/manifest.json'))

function tsProject(name, packageExtra) {
  const root = createProject(name)
  write(root, 'package.json', TS_PACKAGE(packageExtra))
  write(root, 'tsconfig.json', TSCONFIG)
  return root
}

describe('génération TypeScript', () => {
  const roots = []
  const make = (...args) => roots[roots.push(tsProject(...args)) - 1]
  afterAll(() => roots.forEach(removeProject))

  it('produit des fichiers .ts (jamais .js) quand le projet est préparé pour TypeScript', async () => {
    const root = make('ts-basic')
    expect((await runCli(root, ADD_FEATURE)).status).toBe(0)
    const expected = [
      'src/domain/Product.ts',
      'src/repositories/ProductRepository.ts',
      'src/services/ProductService.ts',
      'src/generated/domain/Product.generated.ts',
      'src/generated/repositories/ProductRepository.generated.ts',
      'src/generated/metadata/Product.metadata.json',
      'test/unit/Product.test.ts',
      'test/unit/ProductService.test.ts',
      'src/errors/BusinessError.ts',
      'src/adapters/CapErrorAdapter.ts',
      'src/container.ts',
      'src/generated/index.ts',
      'src/generated/container.generated.ts',
      'srv/catalog/catalog-service.ts'
    ]
    expected.forEach((file) => expect(exists(root, file)).toBe(true))
    const jsFiles = Object.keys(hashTree(root)).filter(
      (file) => /^(src|srv)\//.test(file) && file.endsWith('.js')
    )
    expect(jsFiles).toEqual([])
    expect(manifest(root).language).toBe('ts')
  })

  it('écrit du TypeScript typé, sans require ni module.exports', async () => {
    const root = make('ts-content')
    await runCli(root, ADD_FEATURE)
    const generated = read(root, 'src/generated/domain/Product.generated.ts')
    expect(generated).toContain('export default class ProductGenerated')
    expect(generated).toMatch(/code\?: string \| null/)
    expect(generated).toMatch(/price\?: number \| string \| null/)
    expect(generated).toMatch(/data.price as number | string/)
    const repository = read(root, 'src/generated/repositories/ProductRepository.generated.ts')
    expect(repository).toContain("import type { Products } from '#cds-models/training/catalog'")
    expect(repository).toContain('UPDATE.entity(this.entityName)')
    for (const file of ['src/container.ts', 'src/services/ProductService.ts']) {
      expect(read(root, file)).not.toMatch(/\brequire\(|module\.exports/)
    }
    expect(read(root, 'srv/catalog/catalog-service.ts')).toContain('extends cds.ApplicationService')
  })

  it('ajoute l’extension .js aux imports relatifs dans un projet ESM (NodeNext)', async () => {
    const root = make('ts-esm', { type: 'module' })
    await runCli(root, ADD_FEATURE)
    const service = read(root, 'src/services/ProductService.ts')
    expect(service).toContain("from '../domain/Product.js'")
    expect(service).toContain("from '../errors/BusinessError.js'")
    expect(read(root, 'src/container.ts')).toContain("from './generated/container.generated.js'")
  })

  it('n’ajoute aucune extension dans un projet CommonJS', async () => {
    const root = make('ts-cjs')
    await runCli(root, ADD_FEATURE)
    const service = read(root, 'src/services/ProductService.ts')
    expect(service).toContain("from '../domain/Product'")
    expect(service).not.toMatch(/from '\.[^']*\.js'/)
  })

  it('génère des tests node:test sans dépendance de test supplémentaire', async () => {
    const root = make('ts-tests')
    await runCli(root, ADD_FEATURE)
    const test = read(root, 'test/unit/ProductService.test.ts')
    expect(test).toContain("from 'node:test'")
    expect(test).toContain("from 'node:assert/strict'")
    expect(test).not.toMatch(/\bexpect\(/)
  })

  it('complète actions et CRUD en TypeScript (insertions aux marqueurs)', async () => {
    const root = make('ts-actions')
    await runCli(root, ADD_FEATURE)
    const action = ['add', 'action', 'archive', '--service', 'CatalogService']
    action.push('--entity', 'Products', '--params', 'reason:String(100)', '--yes')
    expect((await runCli(root, action)).status).toBe(0)
    const crud = ['add', 'crud', '--service', 'CatalogService', '--entity', 'Products']
    expect((await runCli(root, [...crud, '--override', '--yes'])).status).toBe(0)
    expect(read(root, 'src/domain/Product.ts')).toContain('archive(_reason: unknown): void')
    expect(read(root, 'src/services/ProductService.ts')).toContain(
      'async createProduct(data: object): Promise<Product>'
    )
    expect(read(root, 'srv/catalog/catalog-service.ts')).toContain('(request: Request)')
  })

  it('est idempotent et reste synchronisé', async () => {
    const root = make('ts-idem')
    await runCli(root, ADD_FEATURE)
    const before = hashTree(root)
    expect((await runCli(root, ADD_FEATURE)).status).toBe(0)
    expect(hashTree(root)).toEqual(before)
    expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)
  })

  it('est vu comme TypeScript par analyze', async () => {
    const root = make('ts-analyze')
    await runCli(root, ADD_FEATURE)
    const { stdout } = await runCli(root, ['analyze', '--json'])
    expect(JSON.parse(stdout).language).toBe('typescript')
  })
})

describe('choix du langage', () => {
  let root
  afterEach(() => removeProject(root))

  it('reste en JavaScript sans tsconfig.json (aucune régression)', async () => {
    root = createProject('ts-none')
    await runCli(root, ADD_FEATURE)
    expect(exists(root, 'src/domain/Product.js')).toBe(true)
    expect(exists(root, 'src/domain/Product.ts')).toBe(false)
    expect(manifest(root).language).toBe('js')
  })

  it('génère en .ts après "init" puis "add typescript" (typescript en devDependencies)', async () => {
    root = createProject('ts-after-init')
    await runCli(root, ['init'])
    expect(manifest(root).language).toBe('js')
    expect((await runCli(root, ['add', 'typescript'])).status).toBe(0)
    expect((await runCli(root, ADD_FEATURE)).status).toBe(0)
    expect(exists(root, 'src/domain/Product.ts')).toBe(true)
    expect(exists(root, 'src/domain/Product.js')).toBe(false)
    expect(manifest(root).language).toBe('ts')
  })

  it('la dépendance typescript suffit, sans tsconfig.json', () => {
    root = createProject('ts-dep-only')
    write(root, 'package.json', TS_PACKAGE())
    expect(resolveLanguage(root)).toBe('ts')
  })

  it('--lang js force le JavaScript malgré tsconfig.json', async () => {
    root = tsProject('ts-forced-js')
    await runCli(root, [...ADD_FEATURE, '--lang', 'js'])
    expect(exists(root, 'src/domain/Product.js')).toBe(true)
    expect(manifest(root).language).toBe('js')
  })

  it('ne mélange pas : un projet déjà généré en JS reste en JS et refuse --lang ts', async () => {
    root = tsProject('ts-existing')
    await runCli(root, [...ADD_FEATURE, '--lang', 'js'])
    expect(resolveLanguage(root)).toBe('js')
    const { status, stdout } = await runCli(root, [...ADD_FEATURE, '--lang', 'ts'])
    expect(status).not.toBe(0)
    expect(stdout).toContain('mélangerait des .js et des .ts')
    expect(exists(root, 'src/domain/Product.ts')).toBe(false)
  })

  it('un manifeste ancien sans langage, déjà peuplé, est traité comme JavaScript', () => {
    root = tsProject('ts-legacy')
    const legacy = { version: 1, entities: { 'a.B': { className: 'B' } } }
    write(root, '.cdx/manifest.json', JSON.stringify(legacy))
    expect(resolveLanguage(root)).toBe('js')
  })

  it('refuse une valeur de --lang inconnue', async () => {
    root = createProject('ts-bad-lang')
    const { status, stdout } = await runCli(root, [...ADD_FEATURE, '--lang', 'rust'])
    expect(status).not.toBe(0)
    expect(stdout).toContain('--lang invalide')
  })
})

describe('withJsExtensions', () => {
  it('ajoute .js aux imports relatifs, y compris types et imports dynamiques', () => {
    const source = [
      "import A from './a'",
      "import type { B } from '../b'",
      "export { C } from './c/d'",
      "const e = await import('./e')"
    ].join('\n')
    expect(withJsExtensions(source)).toBe(
      [
        "import A from './a.js'",
        "import type { B } from '../b.js'",
        "export { C } from './c/d.js'",
        "const e = await import('./e.js')"
      ].join('\n')
    )
  })

  it('laisse intacts les paquets, les extensions existantes et les modules node:', () => {
    const source = "import cds from '@sap/cds'\nimport x from './x.js'\nimport t from 'node:test'\n"
    expect(withJsExtensions(source)).toBe(source)
  })

  it('est idempotent', () => {
    const once = withJsExtensions("import A from './a'\n")
    expect(withJsExtensions(once)).toBe(once)
  })
})
