const fs = require('node:fs')
const path = require('node:path')
const { normalize, singularizeWord, pluralizeWord } = require('../../src/core/names')
const { resolveInProject } = require('../../src/core/paths')
const { renderDiff } = require('../../src/core/diff')
const { Writer } = require('../../src/core/writer')
const {
  assertName,
  assertQualified,
  assertNumericStrategy,
  parseActions
} = require('../../src/core/validate')
const { createProject, removeProject } = require('../helpers/project')

describe('normalisation des noms', () => {
  it.each(['product', 'Product', 'products', 'Products'])('normalise "%s"', (input) => {
    expect(normalize(input)).toMatchObject({
      pascal: 'Product',
      camel: 'product',
      plural: 'Products'
    })
  })

  it('gère kebab-case et PascalCase composés', () => {
    expect(normalize('order-item')).toMatchObject({
      pascal: 'OrderItem',
      kebab: 'order-item',
      plural: 'OrderItems'
    })
    expect(normalize('OrderItem')).toMatchObject({ camel: 'orderItem', pluralKebab: 'order-items' })
  })

  it('gère les pluriels irréguliers et en -y / -es', () => {
    expect(pluralizeWord('category')).toBe('categories')
    expect(singularizeWord('categories')).toBe('category')
    expect(pluralizeWord('box')).toBe('boxes')
    expect(singularizeWord('status')).toBe('status')
  })

  it('rejette une entrée vide', () => {
    expect(() => normalize('---')).toThrow(TypeError)
  })
})

describe('validation des entrées', () => {
  it('refuse les noms malveillants', () => {
    expect(() => assertName('../etc/passwd')).toThrow('invalide')
    expect(() => assertName('a/b')).toThrow('invalide')
    expect(() => assertName('a b')).toThrow('invalide')
  })

  it('valide noms qualifiés, stratégies numériques et actions', () => {
    expect(assertQualified('training.catalog.Products')).toBe('training.catalog.Products')
    expect(() => assertQualified('training..x')).toThrow()
    expect(assertNumericStrategy()).toBe('preserve')
    expect(() => assertNumericStrategy('float')).toThrow('invalide')
    expect(parseActions('a, b')).toEqual(['a', 'b'])
    expect(parseActions('a b')).toEqual(['a', 'b'])
    expect(() => parseActions('a;rm')).toThrow()
  })
})

describe('garde de chemins', () => {
  const root = path.resolve('/tmp/proj-guard')

  it('accepte les chemins dans le projet', () => {
    expect(resolveInProject(root, 'src/a.js')).toBe(path.join(root, 'src', 'a.js'))
  })

  it.each(['../x.js', 'src/../../x.js', 'node_modules/x.js', 'gen/x.js', '.git/config', ''])(
    'refuse "%s"',
    (rel) => {
      expect(() => resolveInProject(root, rel)).toThrow()
    }
  )
})

describe('diff', () => {
  it('affiche uniquement les lignes modifiées avec contexte', () => {
    expect(renderDiff('a\nb\nc', 'a\nB\nc', 1)).toEqual(['  a', '- b', '+ B', '  c'])
  })
})

describe('Writer', () => {
  let root
  beforeEach(() => {
    root = createProject('writer')
  })
  afterEach(() => removeProject(root))
  const file = (rel) => path.join(root, rel)

  it('crée un fichier puis ignore un second appel identique', async () => {
    const writer = new Writer({ root, quiet: true })
    expect(await writer.write('src/a.js', 'const a = 1')).toBe('created')
    expect(await writer.write('src/a.js', 'const a = 1')).toBe('unchanged')
  })

  it('n’écrase pas sans --force et sauvegarde avec --force', async () => {
    await new Writer({ root, quiet: true }).write('src/a.js', 'const a = 1')
    const skipped = new Writer({ root, quiet: true })
    expect(await skipped.write('src/a.js', 'const a = 2')).toBe('skipped')
    expect(fs.readFileSync(file('src/a.js'), 'utf8')).toContain('a = 1')
    const forced = new Writer({ root, force: true, quiet: true })
    expect(await forced.write('src/a.js', 'const a = 2')).toBe('overwritten')
    expect(fs.readFileSync(file('src/a.js.bak'), 'utf8')).toContain('a = 1')
  })

  it('--dry-run n’écrit rien', async () => {
    const writer = new Writer({ root, dryRun: true, quiet: true })
    expect(await writer.write('src/a.js', 'const a = 1')).toBe('created')
    expect(fs.existsSync(file('src/a.js'))).toBe(false)
  })

  it('--no-backup ne crée pas de .bak', async () => {
    await new Writer({ root, quiet: true }).write('db/x.cds', 'a')
    const writer = new Writer({ root, backup: false, quiet: true })
    await writer.write('db/x.cds', 'b', { mode: 'edit' })
    expect(fs.existsSync(file('db/x.cds.bak'))).toBe(false)
  })

  it('rollback restaure les fichiers modifiés et supprime les nouveaux', async () => {
    await new Writer({ root, quiet: true }).write('db/x.cds', 'original')
    const writer = new Writer({ root, quiet: true })
    await writer.write('db/x.cds', 'modifié', { mode: 'edit' })
    await writer.write('src/new.js', 'x')
    await writer.rollback()
    expect(fs.readFileSync(file('db/x.cds'), 'utf8')).toBe('original')
    expect(fs.existsSync(file('src/new.js'))).toBe(false)
  })

  it('refuse un chemin hors projet', async () => {
    const writer = new Writer({ root, quiet: true })
    await expect(writer.write('../evil.js', 'x')).rejects.toThrow('hors du projet')
  })

  it('formate le JS avec Prettier', async () => {
    const writer = new Writer({ root, quiet: true })
    await writer.write('src/a.js', 'const a = {b:1};\n')
    expect(fs.readFileSync(file('src/a.js'), 'utf8')).toBe('const a = { b: 1 }\n')
  })
})

describe('conversion ESM', () => {
  const { toEsm, esmSpecifier } = require('../../src/core/esm')

  it('convertit require / module.exports en import / export', () => {
    const cjs = [
      "const cds = require('@sap/cds')",
      "const { createContainer } = require('../../src/container')",
      "const A = require('./A.generated')",
      'module.exports = class S extends cds.ApplicationService {}'
    ].join('\n')
    expect(toEsm(cjs)).toBe(
      [
        "import cds from '@sap/cds'",
        "import { createContainer } from '../../src/container.js'",
        "import A from './A.generated.js'",
        'export default class S extends cds.ApplicationService {}'
      ].join('\n')
    )
    expect(toEsm('module.exports = {\n  a,\n  b\n}')).toBe('export {\n  a,\n  b\n}')
    expect(toEsm('module.exports = Foo')).toBe('export default Foo')
  })

  it('est idempotent et laisse les paquets et extensions intactes', () => {
    const esm = "import x from 'pkg'\nimport y from './y.js'\nexport default x"
    expect(toEsm(esm)).toBe(esm)
    expect(esmSpecifier('pkg')).toBe('pkg')
    expect(esmSpecifier('./data.json')).toBe('./data.json')
  })
})
