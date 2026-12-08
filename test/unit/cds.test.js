const { parseFields } = require('../../src/cds/fieldSpec')
const { renderEntity } = require('../../src/cds/cdsText')
const { analyzeSchema, mergeUsing, hasUsingFor, setNamespace } = require('../../src/cds/cdsEdit')
const { coerceExpression, mapType, literal } = require('../../src/cds/typemap')
const { loadModel, listEntities } = require('../../src/cds/model')
const { normalizeEntity, hashEntity } = require('../../src/cds/normalize')
const { insertAtMarker, ensureImport } = require('../../src/gen/markers')
const { addExposure } = require('../../src/gen/srvCds')
const { describeAction } = require('../../src/gen/actions')
const { buildMeta } = require('../../src/gen/entityMeta')
const { diffMetadata } = require('../../src/commands/syncReport')
const { createProject, removeProject, write } = require('../helpers/project')

describe('parseFields', () => {
  it('parse la syntaxe de la spec, y compris Decimal(9,2)', () => {
    const fields = parseFields(
      'code:String(30):required,price:Decimal(9,2):required,stock:Integer:default=0,active:Boolean:default=true'
    )
    expect(fields).toEqual([
      { name: 'code', type: 'String', length: 30, required: true },
      { name: 'price', type: 'Decimal', precision: 9, scale: 2, required: true },
      { name: 'stock', type: 'Integer', default: 0 },
      { name: 'active', type: 'Boolean', default: true }
    ])
  })

  it('valide les paramètres par type', () => {
    expect(() => parseFields('a:Boolean:default=maybe')).toThrow('booléenne')
    expect(() => parseFields('a:Decimal(2,5)')).toThrow('Échelle')
    expect(() => parseFields('a:Association')).toThrow('cible')
    expect(() => parseFields('a:Foo')).toThrow('non supporté')
    expect(() => parseFields('a:String,a:String')).toThrow('double')
    expect(() => parseFields('a:Composition(many,x.Y)')).toThrow('backlink')
  })

  it('accepte associations et compositions', () => {
    const [assoc, comp] = parseFields(
      'order:Association(training.orders.Orders):required,items:Composition(many,training.orders.Items,order)'
    )
    expect(assoc).toMatchObject({
      target: 'training.orders.Orders',
      cardinality: 'one',
      required: true
    })
    expect(comp).toMatchObject({ cardinality: 'many', backlink: 'order' })
  })
})

describe('renderEntity', () => {
  it('produit le CDS attendu', () => {
    const fields = parseFields('code:String(30):required,stock:Integer:default=0')
    expect(renderEntity({ name: 'Products', aspects: ['cuid', 'managed'], fields })).toBe(
      'entity Products : cuid, managed {\n  code  : String(30) not null;\n  stock : Integer default 0;\n}'
    )
  })

  it('gère clé explicite et composition many', () => {
    const fields = parseFields('code:String(5):key,items:Composition(many,N.Items,order)')
    const text = renderEntity({ name: 'Orders', fields, namespace: 'N' })
    expect(text).toContain('key code')
    expect(text).toContain('Composition of many Items on items.order = $self;')
  })
})

describe('cdsEdit', () => {
  it('analyse namespaces, entités et ambiguïtés en ignorant les commentaires', () => {
    const text = '// namespace fake;\nnamespace a.b;\nentity X {}\n/* entity Y {} */'
    expect(analyzeSchema(text)).toMatchObject({
      namespaces: ['a.b'],
      entities: ['X'],
      ambiguous: false
    })
    expect(analyzeSchema('namespace a;\nnamespace b;').ambiguous).toBe(true)
    expect(analyzeSchema('namespace a;\ncontext C {}').ambiguous).toBe(true)
  })

  it('complète un import existant sans doublon', () => {
    const src = "namespace a;\nusing { cuid } from '@sap/cds/common';\n"
    const once = mergeUsing(src, ['cuid', 'managed'], '@sap/cds/common')
    expect(once).toContain("using { cuid, managed } from '@sap/cds/common';")
    expect(mergeUsing(once, ['cuid', 'managed'], '@sap/cds/common')).toBe(once)
    expect(once.match(/using/g)).toHaveLength(1)
  })

  it('ajoute un import absent après le namespace', () => {
    const out = mergeUsing('namespace a;\nentity X {}', ['cuid'], '@sap/cds/common')
    expect(out.indexOf('namespace a;')).toBeLessThan(out.indexOf('using'))
    expect(hasUsingFor(out, '@sap/cds/common', 'cuid')).toBe(true)
  })

  it('ne duplique pas un import avec alias', () => {
    const src = "using { a.b as c } from './x';\n"
    expect(mergeUsing(src, ['a.b as c'], './x')).toBe(src)
  })

  it('ajoute un namespace explicite', () => {
    expect(setNamespace('entity X {}', 'a.b')).toBe('namespace a.b;\n\nentity X {}')
  })
})

describe('typemap', () => {
  it('préserve Decimal et Int64 par défaut', () => {
    expect(coerceExpression('cds.Decimal', 'v')).toBe('v')
    expect(coerceExpression('cds.Int64', 'v')).toBe('v')
    expect(coerceExpression('cds.Decimal', 'v', 'number')).toBe('Number(v)')
    expect(coerceExpression('cds.Int64', 'v', 'bigint')).toBe('BigInt(v)')
    expect(coerceExpression('cds.Decimal', 'v', 'bigint')).toBe('v')
  })

  it('convertit les types simples et échappe les littéraux', () => {
    expect(coerceExpression('cds.Integer', 'v')).toBe('Number(v)')
    expect(coerceExpression('cds.Boolean', 'v')).toBe('Boolean(v)')
    expect(mapType('cds.Unknown').kind).toBe('raw')
    expect(literal("it's")).toBe("'it\\'s'")
    expect(literal(undefined)).toBe('undefined')
  })
})

describe('markers', () => {
  it('insère avant le marqueur et reste idempotent pour les imports', () => {
    const base = 'a\n// cdx:imports\nb'
    expect(insertAtMarker(base, 'imports', 'x').content).toBe('a\nx\n// cdx:imports\nb')
    expect(insertAtMarker('sans marqueur', 'imports', 'x').found).toBe(false)
    const once = ensureImport(base, 'const A = 1', 'A')
    expect(ensureImport(once, 'const A = 1', 'A')).toBe(once)
  })
})

describe('modèle CSN', () => {
  let root
  beforeAll(() => {
    root = createProject('csn')
  })
  afterAll(() => removeProject(root))

  it('normalise l’entité fixture avec les champs des aspects', async () => {
    const csn = await loadModel(root)
    expect(listEntities(csn).map((e) => e.fqn)).toContain('training.catalog.Products')
    const entity = normalizeEntity(csn, 'training.catalog.Products')
    expect(entity.includes).toEqual(['cuid', 'managed'])
    expect(entity.keys).toEqual(['ID'])
    expect(entity.fields.find((f) => f.name === 'createdAt').origin).toBe('managed')
    expect(entity.fields.find((f) => f.name === 'price')).toMatchObject({ precision: 9, scale: 2 })
  })

  it('hash stable, insensible à la position et à l’ordre, sensible au contenu', async () => {
    const before = hashEntity(normalizeEntity(await loadModel(root), 'training.catalog.Products'))
    const original = require('node:fs').readFileSync(`${root}/db/schema.cds`, 'utf8')
    write(root, 'db/schema.cds', `\n\n// commentaire\n${original}`)
    const moved = hashEntity(normalizeEntity(await loadModel(root), 'training.catalog.Products'))
    expect(moved).toBe(before)
    write(root, 'db/schema.cds', original.replace('String(100)', 'String(150)'))
    const changed = hashEntity(normalizeEntity(await loadModel(root), 'training.catalog.Products'))
    expect(changed).not.toBe(before)
    write(root, 'db/schema.cds', original)
  })

  it('génère les métadonnées et la différence entre deux versions', async () => {
    const csn = await loadModel(root)
    const meta = buildMeta(normalizeEntity(csn, 'training.catalog.Products'))
    expect(meta.hasStock).toBe(true)
    expect(meta.persistFields).not.toContain('createdAt')
    const older = JSON.parse(JSON.stringify(meta.metadata))
    older.fields.legacy = { kind: 'scalar', cdsType: 'cds.String', length: 5 }
    older.fields.price.precision = 5
    delete older.fields.code
    const diff = diffMetadata(older, meta.metadata)
    expect(diff.added.map((f) => f.name)).toEqual(['code'])
    expect(diff.removed.map((f) => f.name)).toEqual(['legacy'])
    expect(diff.changed.map((f) => f.name)).toEqual(['price'])
  })
})

describe('exposition dans un service existant', () => {
  const meta = {
    namespace: 'training.catalog',
    entityName: 'Products',
    className: 'Product',
    hasStock: true,
    hasActive: true
  }
  const infos = ['decreaseStock'].map((a) => describeAction(a, meta))
  const spec = {
    meta,
    infos,
    serviceName: 'CatalogService',
    usingPath: '../../db/schema',
    route: 'catalog'
  }

  it('ajoute le service s’il est absent', () => {
    const out = addExposure("using { x } from './y';\n", spec)
    expect(out).toContain('service CatalogService')
    expect(out).toContain('action decreaseStock(quantity : Integer) returns Products;')
  })

  it('ajoute l’entité puis les actions manquantes, sans doublon', () => {
    const base =
      "using { training.catalog as db } from '../../db/schema';\nservice CatalogService {\n}\n"
    const withEntity = addExposure(base, spec)
    expect(withEntity).toContain('entity Products as projection on db.Products actions {')
    const more = addExposure(withEntity, {
      ...spec,
      infos: ['decreaseStock', 'increaseStock'].map((a) => describeAction(a, meta))
    })
    expect(more.match(/action decreaseStock/g)).toHaveLength(1)
    expect(more).toContain('action increaseStock')
  })

  it('ajoute un bloc actions à une projection simple', () => {
    const base =
      "using { training.catalog as db } from '../../db/schema';\nservice CatalogService {\n  entity Products as projection on db.Products;\n}\n"
    const out = addExposure(base, spec)
    expect(out).toContain('db.Products actions {')
    expect(out).toContain('action decreaseStock')
  })
})

describe('CSV de données', () => {
  const { reconcileCsv, parseCsv } = require('../../src/gen/dataCsv')

  it('crée un fichier avec l’entête du schéma', () => {
    expect(reconcileCsv(null, ['ID', 'name'])).toBe('ID;name\n')
  })

  it('ajoute les nouvelles colonnes, retire les supprimées et garde les valeurs', () => {
    const existing = 'ID;name;old\n1;"a;b";x\n2;c;y\n'
    expect(reconcileCsv(existing, ['ID', 'code', 'name'])).toBe('ID;code;name\n1;;"a;b"\n2;;c\n')
  })

  it('est idempotent et respecte le séparateur existant', () => {
    const once = reconcileCsv('ID,name\n1,a\n', ['ID', 'name'])
    expect(once).toBe('ID,name\n1,a\n')
    expect(reconcileCsv(once, ['ID', 'name'])).toBe(once)
    expect(parseCsv('a;"x""y"\n', ';')).toEqual([['a', 'x"y']])
  })
})
