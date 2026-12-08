const YAML = require('yaml')
const { buildExtension } = require('../../src/env/mta/extension')
const { parseMtaOptions } = require('../../src/env/mta/options')
const { resolveMtaextFile } = require('../../src/env/mta/convention')

const BASE = {
  file: 'mta.yaml',
  id: 'bookshop',
  version: '1.0.0',
  schemaVersion: '3.3.0',
  modules: [
    { name: 'bookshop-srv', type: 'nodejs' },
    { name: 'bookshop-db-deployer', type: 'hdb' },
    { name: 'bookshop-app', type: 'html5' }
  ],
  resources: [
    { name: 'bookshop-db', type: 'com.sap.xs.hdi-container', service: 'hana' },
    { name: 'bookshop-auth', type: 'org.cloudfoundry.managed-service', service: 'xsuaa' }
  ]
}
const spec = (name, type, extra = {}) => ({
  profile: { name, type },
  database: { kind: 'hana' },
  auth: { kind: 'xsuaa', xsuaa: { plan: 'application' } },
  ...extra
})
const build = (profile, options = {}, existing = null) =>
  buildExtension({ base: BASE, spec: profile, options: parseMtaOptions(options), existing })

describe('buildExtension', () => {
  it('crée un descripteur valide qui étend exactement le mta.yaml', () => {
    const result = build(spec('qua', 'test'))
    const doc = YAML.parse(result.text)
    expect(doc).toMatchObject({
      '_schema-version': '3.3.0',
      ID: 'bookshop-qua',
      extends: 'bookshop'
    })
    expect(doc.modules.map((m) => m.name)).toEqual(['bookshop-srv', 'bookshop-db-deployer'])
    expect(doc.modules[0].parameters).toEqual({ memory: '512M', 'disk-quota': '1G', instances: 1 })
    expect(doc.resources.map((r) => [r.name, r.parameters['service-plan']])).toEqual([
      ['bookshop-db', 'hdi-shared'],
      ['bookshop-auth', 'application']
    ])
    expect(result.services).toEqual(['hana (hdi-shared)', 'xsuaa (application)'])
  })

  it('dimensionne la production plus largement que le développement', () => {
    const prod = YAML.parse(build(spec('production', 'production')).text)
    expect(prod.modules[0].parameters).toMatchObject({ memory: '1G', instances: 2 })
    const dev = YAML.parse(build(spec('development', 'development')).text)
    expect(dev.modules[0].parameters).toMatchObject({ memory: '256M', instances: 1 })
  })

  it('ne référence que des modules et ressources présents dans mta.yaml', () => {
    const result = build(spec('qua', 'test'))
    expect(result.modules.every((n) => BASE.modules.some((m) => m.name === n))).toBe(true)
    expect(result.resources.every((n) => BASE.resources.some((r) => r.name === n))).toBe(true)
  })

  it('est idempotent : une seconde exécution ne change rien ni ne duplique', () => {
    const options = { route: ['app-qua.example.com'], param: ['deploy_mode=blue-green'] }
    const first = build(spec('qua', 'test'), options)
    const second = build(spec('qua', 'test'), options, first.text)
    expect(second.text).toBe(first.text)
    const doc = YAML.parse(second.text)
    expect(doc.modules.filter((m) => m.name === 'bookshop-srv')).toHaveLength(1)
    expect(doc.modules[0].parameters.routes).toEqual([{ route: 'app-qua.example.com' }])
  })

  it('préserve commentaires, clés personnalisées et surcharges existantes', () => {
    const existing = [
      '# note de l’équipe',
      '_schema-version: 3.3.0',
      'ID: bookshop-qua',
      'extends: bookshop',
      'custom-key: garde-moi',
      'modules:',
      '  - name: bookshop-srv',
      '    parameters:',
      '      memory: 2G # choix validé',
      ''
    ].join('\n')
    const result = build(spec('qua', 'test'), {}, existing)
    expect(result.text).toContain('# note de l’équipe')
    expect(result.text).toContain('# choix validé')
    const doc = YAML.parse(result.text)
    expect(doc['custom-key']).toBe('garde-moi')
    expect(doc.modules[0].parameters.memory).toBe('2G')
    expect(doc.modules[0].parameters.instances).toBe(1)
  })

  it('une option explicite remplace la valeur par défaut', () => {
    const doc = YAML.parse(build(spec('prod', 'production'), { memory: '2g', instances: 3 }).text)
    expect(doc.modules[0].parameters).toMatchObject({ memory: '2G', instances: 3 })
  })

  it('refuse un extends différent de l’ID du mta.yaml', () => {
    const existing = '_schema-version: 3.3.0\nID: x-qua\nextends: autre\n'
    expect(() => build(spec('qua', 'test'), {}, existing)).toThrow(/extends "autre"/)
  })

  it('signale un service BTP attendu mais absent de mta.yaml', () => {
    const result = build(spec('qua', 'test', { auth: { kind: 'ias', xsuaa: {} } }))
    expect(result.warnings.join()).toMatch(/"identity".*absent de mta\.yaml/)
  })

  it('applique les plans des services BTP simples présents', () => {
    const resources = [...BASE.resources, { name: 'dest', type: 'x', service: 'destination' }]
    const result = buildExtension({
      base: { ...BASE, resources },
      spec: spec('qua', 'test'),
      options: parseMtaOptions({ btpServices: ['destination'] })
    })
    const dest = YAML.parse(result.text).resources.find((r) => r.name === 'dest')
    expect(dest.parameters['service-plan']).toBe('lite')
  })
})

describe('parseMtaOptions', () => {
  it.each([
    [{ param: ['db_password=abc'] }, /aucun secret/],
    [{ param: ['client_secret=abc'] }, /aucun secret/],
    [{ param: ['token_value=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9xx'] }, /aucun secret/],
    [{ param: ['k=-----BEGIN PRIVATE KEY-----'] }, /invalide|secret/],
    [{ memory: 'beaucoup' }, /--memory invalide/],
    [{ instances: 0 }, /--instances invalide/],
    [{ route: ['pas un hote'] }, /--route invalide/],
    [{ btpServices: ['nimporte'] }, /Service BTP inconnu/]
  ])('refuse %j', (opts, message) => {
    expect(() => parseMtaOptions(opts)).toThrow(message)
  })
})

describe('resolveMtaextFile', () => {
  it('suit la convention par défaut', () => {
    const name = (n, t) => resolveMtaextFile({ name: n, type: t })
    expect(name('development', 'development')).toBe('envs/mta-dev.mtaext')
    expect(name('hybrid', 'hybrid')).toBe('envs/mta-hybrid.mtaext')
    expect(name('qua', 'test')).toBe('envs/mta-qua.mtaext')
    expect(name('production', 'production')).toBe('envs/mta-prod.mtaext')
    expect(name('sandbox', 'custom')).toBe('envs/mta-sandbox.mtaext')
  })

  it('privilégie l’option, puis la correspondance enregistrée, puis le motif configurable', () => {
    const profile = { name: 'qua', type: 'test' }
    const both = { file: 'mta-x.mtaext', recorded: 'mta-y.mtaext' }
    expect(resolveMtaextFile(profile, both)).toBe('mta-x.mtaext')
    expect(resolveMtaextFile(profile, { recorded: 'mta-y.mtaext' })).toBe('mta-y.mtaext')
    expect(resolveMtaextFile(profile, { pattern: 'ext-{short}.mtaext' })).toBe('ext-qua.mtaext')
  })

  it('accepte un sous-dossier du projet, y compris à la racine', () => {
    const profile = { name: 'q', type: 'test' }
    expect(resolveMtaextFile(profile, { file: 'deploy/envs/x.mtaext' })).toBe(
      'deploy/envs/x.mtaext'
    )
    expect(resolveMtaextFile(profile, { file: 'x.mtaext' })).toBe('x.mtaext')
    expect(resolveMtaextFile(profile, { pattern: 'mta-{short}.mtaext' })).toBe('mta-qua.mtaext')
  })

  it.each([
    '../evil.mtaext',
    'a/../b.mtaext',
    '/abs.mtaext',
    'C:/abs.mtaext',
    'a/b/c/d.mtaext',
    'a//b.mtaext',
    'x.yaml',
    'sh;rm.mtaext'
  ])('refuse %j', (file) => {
    expect(() => resolveMtaextFile({ name: 'q', type: 'test' }, { file })).toThrow(/invalide/)
  })
})
