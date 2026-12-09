const fs = require('node:fs')
const path = require('node:path')
const { createProject, removeProject, runCli, read, write, exists } = require('../helpers/project')

const SCHEMA = 'db/schema.cds'
const NAMESPACE = 'training.catalog'

/** Service OData déjà importé : cds.requires + modèle CDS sur disque (comme après connect import). */
function addImportedService(root) {
  const pkg = JSON.parse(read(root, 'package.json'))
  pkg.cds = {
    requires: {
      ZSALES_SRV: { kind: 'odata', model: 'srv/external/ZSALES_SRV' }
    }
  }
  write(root, 'package.json', JSON.stringify(pkg, null, 2))
  write(
    root,
    'srv/external/ZSALES_SRV.cds',
    'service ZSALES_SRV {\n  entity Orders {\n    key ID : UUID;\n    total : Decimal(9,2);\n  }\n}\n'
  )
}

describe('add entity --from : base de la nouvelle entité', () => {
  let root
  beforeEach(() => {
    root = createProject('entity-source')
  })
  afterEach(() => removeProject(root))

  describe('--from db', () => {
    it('copie les champs d’une entité de db/ et garde les aspects managed', async () => {
      const args = [
        'add',
        'entity',
        'Items',
        '--from',
        'db',
        '--based-on',
        `${NAMESPACE}.Products`,
        '--schema',
        SCHEMA,
        '--namespace',
        NAMESPACE,
        '--no-codegen',
        '--yes'
      ]
      const result = await runCli(root, args)
      expect(result.status).toBe(0)
      const schema = read(root, SCHEMA)
      expect(schema).toMatch(/entity Items : managed \{/)
      expect(schema).toMatch(/key ID\s+: UUID;/)
      expect(schema).toMatch(/code\s+: String\(30\) not null;/)
      expect(schema).toMatch(/price\s+: Decimal\(9,2\) not null;/)
      expect(schema).not.toMatch(/createdAt/)
    })

    it('refuse une entité de base inconnue', async () => {
      const result = await runCli(root, [
        'add',
        'entity',
        'Items',
        '--from',
        'db',
        '--based-on',
        `${NAMESPACE}.Absent`,
        '--schema',
        SCHEMA,
        '--namespace',
        NAMESPACE,
        '--no-codegen',
        '--yes'
      ])
      expect(result.status).not.toBe(0)
      expect(read(root, SCHEMA)).not.toMatch(/entity Items/)
    })
  })

  describe('--from odata', () => {
    it('crée l’entité distante et son service consommateur depuis un service importé', async () => {
      addImportedService(root)
      const result = await runCli(root, [
        'add',
        'entity',
        'Orders',
        '--from',
        'odata',
        '--odata-service',
        'ZSALES_SRV',
        '--entities',
        'Orders',
        '--consumer',
        'SalesConsumer',
        '--yes'
      ])
      expect(result.status).toBe(0)
      expect(exists(root, 'srv/sales-consumer')).toBe(true)
      const services = fs
        .readdirSync(path.join(root, 'srv/sales-consumer'), { recursive: true })
        .map(String)
      expect(services.some((file) => file.endsWith('.cds'))).toBe(true)
    })

    it('refuse sans service OData importé', async () => {
      const result = await runCli(root, ['add', 'entity', 'Orders', '--from', 'odata', '--yes'])
      expect(result.status).not.toBe(0)
    })

    it('refuse un --odata-service absent des services importés', async () => {
      addImportedService(root)
      const result = await runCli(root, [
        'add',
        'entity',
        'Orders',
        '--from',
        'odata',
        '--odata-service',
        'ZINCONNU_SRV',
        '--yes'
      ])
      expect(result.status).not.toBe(0)
    })
  })

  it.each([
    ['--based-on sans --from db', ['--based-on', `${NAMESPACE}.Products`]],
    ['--odata-service sans --from odata', ['--odata-service', 'ZSALES_SRV']],
    ['--entities sans --from odata', ['--entities', 'Orders']],
    ['une source inconnue', ['--from', 'ftp']]
  ])('refuse %s', async (_label, extra) => {
    const result = await runCli(root, [
      'add',
      'entity',
      'Items',
      '--schema',
      SCHEMA,
      '--namespace',
      NAMESPACE,
      '--no-codegen',
      '--yes',
      ...extra
    ])
    expect(result.status).not.toBe(0)
    expect(read(root, SCHEMA)).not.toMatch(/entity Items/)
  })
})
