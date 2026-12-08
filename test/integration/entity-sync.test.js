const { compileCds } = require('../../src/core/cdsRunner')
const fs = require('node:fs')
const path = require('node:path')
const {
  createProject,
  removeProject,
  runCli,
  read,
  exists,
  write,
  FEATURE_ARGS
} = require('../helpers/project')

const ENTITY_ARGS = [
  'g',
  'entity',
  '--no-codegen',
  'Customer',
  '--schema',
  'db/schema.cds',
  '--namespace',
  'training.catalog',
  '--aspects',
  'cuid,managed',
  '--fields',
  'name:String(100):required,vip:Boolean:default=false'
]

describe('cdx generate entity', () => {
  let root
  beforeEach(async () => {
    root = createProject('entity')
  })
  afterEach(async () => removeProject(root))

  it('ajoute l’entité, complète l’import et sauvegarde', async () => {
    const other = [
      'namespace training.catalog;',
      '',
      "using { cuid } from '@sap/cds/common';",
      '',
      'entity Tags : cuid {',
      '  label : String(10);',
      '}',
      ''
    ].join('\n')
    write(root, 'db/other.cds', other)
    const result = await runCli(root, [
      ...ENTITY_ARGS.slice(0, 4),
      '--schema',
      'db/other.cds',
      ...ENTITY_ARGS.slice(6)
    ])
    expect(result.status).toBe(0)
    const schema = read(root, 'db/other.cds')
    expect(schema).toContain('entity Customers : cuid, managed {')
    expect(schema).toContain("using { cuid, managed } from '@sap/cds/common';")
    expect(schema.match(/using \{/g)).toHaveLength(1)
    expect(exists(root, 'db/other.cds.bak')).toBe(true)
    expect(result.stdout).toContain('Compilation CDS réussie')
  })

  it('refuse un doublon et ne modifie pas le fichier', async () => {
    expect((await runCli(root, ENTITY_ARGS)).status).toBe(0)
    const before = read(root, 'db/schema.cds')
    const second = await runCli(root, ENTITY_ARGS)
    expect(second.status).not.toBe(0)
    expect(second.stdout).toContain('existe déjà')
    expect(read(root, 'db/schema.cds')).toBe(before)
  })

  it('--dry-run affiche sans écrire', async () => {
    const before = read(root, 'db/schema.cds')
    const result = await runCli(root, [...ENTITY_ARGS, '--dry-run'])
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('+ entity Customers')
    expect(read(root, 'db/schema.cds')).toBe(before)
  })

  it('restaure automatiquement le fichier si la compilation échoue', async () => {
    const before = read(root, 'db/schema.cds')
    const args = [
      'g',
      'entity',
      'Broken',
      '--schema',
      'db/schema.cds',
      '--aspects',
      'cuid',
      '--fields',
      'items:Composition(many,training.catalog.Products,nope)'
    ]
    const result = await runCli(root, args)
    expect(result.status).not.toBe(0)
    expect(result.stdout).toContain('restauré')
    expect(read(root, 'db/schema.cds')).toBe(before)
  })

  it('refuse un chemin hors db/ et un schéma hors projet', async () => {
    expect(
      (
        await runCli(root, [
          'g',
          'entity',
          'X',
          '--schema',
          '../x.cds',
          '--namespace',
          'a',
          '--fields',
          'a:String'
        ])
      ).status
    ).not.toBe(0)
    expect(
      (
        await runCli(root, [
          'g',
          'entity',
          'X',
          '--schema',
          'srv/x.cds',
          '--namespace',
          'a',
          '--fields',
          'a:String'
        ])
      ).status
    ).not.toBe(0)
  })

  it('exige un namespace explicite plutôt que de l’inventer', async () => {
    write(root, 'db/schema.cds', 'entity Legacy { key id : Integer; }\n')
    const result = await runCli(root, [
      'g',
      'entity',
      'Item',
      '--schema',
      'db/schema.cds',
      '--aspects',
      'cuid',
      '--fields',
      'a:String'
    ])
    expect(result.status).not.toBe(0)
    expect(result.stdout).toContain('--namespace')
  })

  it('crée un fichier dédié avec namespace et import dans db/index.cds', async () => {
    const args = [
      'g',
      'entity',
      'Invoice',
      '--schema',
      'db/billing/invoices.cds',
      '--namespace',
      'training.billing',
      '--aspects',
      'cuid',
      '--fields',
      'amount:Decimal(9,2):required,customer:Association(training.catalog.Products)'
    ]
    const result = await runCli(root, args)
    expect(result.status).toBe(0)
    const file = read(root, 'db/billing/invoices.cds')
    expect(file).toContain('namespace training.billing;')
    expect(file).toContain('Association to CatalogProducts')
    expect(read(root, 'db/billing/index.cds')).toContain("using from './invoices';")
    expect(read(root, 'db/index.cds')).toContain("using from './billing';")
    expect(read(root, 'db/index.cds')).toContain("using from './schema';")
  })
})

describe('cdx sync', () => {
  let root
  const schema = () => read(root, 'db/schema.cds')
  beforeAll(async () => {
    root = createProject('sync')
    expect((await runCli(root, ['init'])).status).toBe(0)
    expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)
  })
  afterAll(async () => removeProject(root))

  it('détecte la désynchronisation (--check) sans rien écrire puis synchronise', async () => {
    write(
      root,
      'db/schema.cds',
      schema()
        .replace(
          'stock       : Integer default 0;',
          "stock       : Integer default 0;\n  currency    : String(3) default 'EUR';"
        )
        .replace('String(100)', 'String(150)')
    )
    const customBefore = read(root, 'src/domain/Product.js')
    const generatedBefore = read(root, 'src/generated/domain/Product.generated.js')
    const check = await runCli(root, ['sync', 'all', '--check'])
    expect(check.status).not.toBe(0)
    expect(read(root, 'src/generated/domain/Product.generated.js')).toBe(generatedBefore)

    const sync = await runCli(root, ['sync', 'entity', 'training.catalog.Products'])
    expect(sync.status).toBe(0)
    expect(sync.stdout).toContain('champ ajouté')
    expect(read(root, 'src/generated/domain/Product.generated.js')).toContain(
      "data.currency == null ? 'EUR'"
    )
    expect(
      JSON.parse(read(root, 'src/generated/metadata/Product.metadata.json')).fields.name.length
    ).toBe(150)
    expect(read(root, 'src/domain/Product.js')).toBe(customBefore)
    expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)
  })

  it('est idempotent', async () => {
    const before = read(root, '.cdx/manifest.json')
    expect((await runCli(root, ['sync', 'all'])).status).toBe(0)
    expect(read(root, '.cdx/manifest.json')).toBe(before)
  })

  it('bloque la suppression d’un champ encore utilisé, sauf --accept-breaking', async () => {
    write(root, 'db/schema.cds', schema().replace('  description : String(500);\n', ''))
    write(
      root,
      'src/services/ProductService.js',
      `${read(root, 'src/services/ProductService.js')}\n// usage de description\n`
    )
    const blocked = await runCli(root, ['sync', 'all'])
    expect(blocked.status).not.toBe(0)
    expect(blocked.stdout).toContain('src/services/ProductService.js')
    expect(read(root, 'src/generated/domain/Product.generated.js')).toContain('description')

    const forced = await runCli(root, ['sync', 'all', '--accept-breaking'])
    expect(forced.status).toBe(0)
    expect(read(root, 'src/generated/domain/Product.generated.js')).not.toContain('description')
    expect(read(root, 'src/services/ProductService.js')).toContain('usage de description')
  })

  it('signale une entité disparue du modèle', async () => {
    write(root, 'srv/catalog/catalog-service.cds', '')
    write(
      root,
      'db/schema.cds',
      "namespace training.catalog;\n\nusing { cuid } from '@sap/cds/common';\n\nentity Others : cuid { name : String(10); }\n"
    )
    const result = await runCli(root, ['sync', 'all', '--check'])
    expect(result.status).not.toBe(0)
    expect(result.stdout).toContain('disparu')
    expect(fs.existsSync(path.join(root, 'src/domain/Product.js'))).toBe(true)
  })
})

describe('cdx doctor', () => {
  it('détecte un index manquant et le corrige avec --fix', async () => {
    const root = createProject('doctor')
    try {
      fs.rmSync(path.join(root, 'srv', 'index.cds'))
      expect((await runCli(root, ['doctor'])).status).not.toBe(0)
      expect((await runCli(root, ['doctor', '--fix'])).status).toBe(0)
      expect(exists(root, 'srv/index.cds')).toBe(true)
      expect(exists(root, 'src/container.js')).toBe(true)
    } finally {
      removeProject(root)
    }
  })
})

describe('cdx generate entity (service optionnel)', () => {
  const base = [
    'g',
    'entity',
    '--schema',
    'db/schema.cds',
    '--namespace',
    'training.catalog',
    '--aspects',
    'cuid'
  ]

  it('génère classes et CSV mais aucun service par défaut', async () => {
    const root = createProject('noservice')
    try {
      const result = await runCli(root, [
        ...base,
        'Customer',
        '--fields',
        'name:String(50):required'
      ])
      expect(result.status).toBe(0)
      expect(exists(root, 'src/services/CustomerService.js')).toBe(true)
      expect(exists(root, 'db/data/training.catalog-Customers.csv')).toBe(true)
      expect(exists(root, 'srv/catalog')).toBe(false)
    } finally {
      removeProject(root)
    }
  })

  it('avec --service, expose chaque nouvelle entité dans le même service', async () => {
    const root = createProject('withservice')
    try {
      const service = ['--service', 'CatalogService']
      expect(
        (await runCli(root, [...base, 'Customer', '--fields', 'name:String(50)', ...service]))
          .status
      ).toBe(0)
      expect(
        (await runCli(root, [...base, 'Supplier', '--fields', 'label:String(20)', ...service]))
          .status
      ).toBe(0)
      const cds = read(root, 'srv/catalog/catalog-service.cds')
      expect(cds).toContain('service CatalogService')
      expect(cds).toContain('entity Customers')
      expect(cds).toContain('entity Suppliers')
      expect(read(root, 'srv/catalog/index.cds')).toContain("using from './catalog-service';")
      expect(read(root, 'srv/index.cds')).toContain("using from './catalog';")
      expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)
    } finally {
      removeProject(root)
    }
  })
})

describe('cdx generate cds-service', () => {
  it('expose les entités choisies dans un service nommé, et seulement celles-là', async () => {
    const root = createProject('cdsservice')
    try {
      const orders = [
        'namespace training.orders;',
        '',
        "using { cuid } from '@sap/cds/common';",
        '',
        'entity Orders : cuid {',
        '  number : String(10);',
        '}',
        '',
        'entity Invoices : cuid {',
        '  label : String(10);',
        '}',
        ''
      ].join(String.fromCharCode(10))
      write(root, 'db/orders.cds', orders)
      const index = ["using from './schema';", "using from './orders';", ''].join(
        String.fromCharCode(10)
      )
      write(root, 'db/index.cds', index)
      const args = [
        'g',
        'cds-service',
        'SalesService',
        '--entities',
        'Products,training.orders.Orders',
        '--actions',
        'decreaseStock'
      ]
      const result = await runCli(root, args)
      expect(result.status).toBe(0)
      const cds = read(root, 'srv/sales/sales-service.cds')
      expect(cds).toContain('service SalesService')
      expect(cds).toContain('entity Products as projection on catalog.Products')
      expect(cds).toContain('entity Orders as projection on orders.Orders')
      expect(cds).not.toContain('Invoices')
      expect(read(root, 'srv/index.cds')).toContain("using from './sales';")
      expect(read(root, 'srv/sales/sales-service.js')).toContain('decreaseStockProductHandler')
      expect(compileCds(root)).toMatchObject({ ok: true })
      expect((await runCli(root, args)).status).toBe(0)
      expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)
    } finally {
      removeProject(root)
    }
  })

  it('refuse une entité inconnue et un nom invalide', async () => {
    const root = createProject('cdsservice-bad')
    try {
      expect(
        (await runCli(root, ['g', 'cds-service', 'S', '--entities', 'Ghosts'])).status
      ).not.toBe(0)
      expect(
        (await runCli(root, ['g', 'cds-service', '../x', '--entities', 'Products'])).status
      ).not.toBe(0)
      expect((await runCli(root, ['g', 'cds-service', 'S'])).status).not.toBe(0)
    } finally {
      removeProject(root)
    }
  })
})

describe('projet ESM ("type": "module")', () => {
  it('génère de l’ESM valide (aucun require, node --check OK)', async () => {
    const { spawnSync } = require('node:child_process')
    const root = createProject('esm')
    try {
      const pkg = JSON.parse(read(root, 'package.json'))
      write(root, 'package.json', JSON.stringify({ ...pkg, type: 'module' }))
      await runCli(root, ['init'])
      expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)
      const files = [
        'srv/catalog/catalog-service.js',
        'src/container.js',
        'src/domain/Product.js',
        'src/services/ProductService.js',
        'src/generated/index.js',
        'src/generated/container.generated.js',
        'src/generated/domain/Product.generated.js',
        'src/generated/repositories/ProductRepository.generated.js'
      ]
      for (const file of files) {
        expect(read(root, file)).not.toMatch(/\brequire\(|module\.exports/)
        const check = spawnSync(process.execPath, ['--check', file], {
          cwd: root,
          encoding: 'utf8'
        })
        expect(check.stderr).toBe('')
      }
      expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)
    } finally {
      removeProject(root)
    }
  })
})

describe('cdx convert', () => {
  it('aligne le JS généré sur le "type" du package.json, dans les deux sens', async () => {
    const { spawnSync } = require('node:child_process')
    const root = createProject('convert')
    try {
      await runCli(root, ['init'])
      expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)
      expect(read(root, 'srv/catalog/catalog-service.js')).toContain('require(')

      const pkg = JSON.parse(read(root, 'package.json'))
      write(root, 'package.json', JSON.stringify({ ...pkg, type: 'module' }))
      expect((await runCli(root, ['convert', '--dry-run'])).status).toBe(0)
      expect(read(root, 'src/container.js')).toContain('require(')

      expect((await runCli(root, ['convert'])).status).toBe(0)
      const files = ['srv/catalog/catalog-service.js', 'src/domain/Product.js', 'src/container.js']
      for (const file of files) {
        expect(read(root, file)).not.toMatch(/\brequire\(|module\.exports/)
        expect(
          spawnSync(process.execPath, ['--check', file], { cwd: root, encoding: 'utf8' }).stderr
        ).toBe('')
      }
      expect(read(root, 'src/generated/index.js')).toContain('export {')
      expect((await runCli(root, ['convert'])).stdout).toContain('0 fichier(s)')
      expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)

      write(root, 'package.json', JSON.stringify(pkg))
      expect((await runCli(root, ['convert'])).status).toBe(0)
      expect(read(root, 'src/domain/Product.js')).toContain(
        "require('../generated/domain/Product.generated')"
      )
      expect((await runCli(root, ['convert', '--to', 'bogus'])).status).not.toBe(0)
    } finally {
      removeProject(root)
    }
  })
})

describe('CSV db/data', () => {
  it('est créé avec l’entête du schéma puis suit les évolutions du schéma', async () => {
    const root = createProject('csv')
    try {
      await runCli(root, ['init'])
      expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)
      const file = 'db/data/training.catalog-Products.csv'
      expect(read(root, file)).toBe('ID;code;name;description;price;stock;active\n')

      write(root, file, `${read(root, file)}1;P1;Pen;;1.5;5;true\n`)
      const schema = read(root, 'db/schema.cds')
      write(
        root,
        'db/schema.cds',
        schema.replace(
          '  stock       : Integer default 0;',
          "  stock       : Integer default 0;\n  currency    : String(3) default 'EUR';"
        )
      )
      expect((await runCli(root, ['sync', 'all', '--check'])).status).not.toBe(0)
      expect((await runCli(root, ['sync', 'all'])).status).toBe(0)
      expect(read(root, file)).toBe(
        'ID;code;name;description;price;stock;currency;active\n1;P1;Pen;;1.5;5;;true\n'
      )
      expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)
    } finally {
      removeProject(root)
    }
  })
})
