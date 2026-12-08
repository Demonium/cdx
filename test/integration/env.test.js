const fs = require('node:fs')
const path = require('node:path')
const out = require('../../src/core/logger')
const { createContext } = require('../../src/context')
const { runEnvAdd } = require('../../src/commands/env')
const { normalizeSpec, validateSpec, DATABASES } = require('../../src/env/environmentSpec')
const { discoverRoles } = require('../../src/env/roles')
const { redactText, redactValue } = require('../../src/env/redact')
const { snapshotProject, restoreProject } = require('../../src/env/snapshot')
const { regenerateXsuaa } = require('../../src/env/xsuaa')
const { runWizard, parseAttributes } = require('../../src/env/wizard')
const { createProject, removeProject, runCli, read, exists, write } = require('../helpers/project')
const { createFakeCds } = require('../helpers/envFake')

let root
let silent
beforeEach(() => {
  root = createProject('env')
  silent = []
  out.setSink((text) => silent.push(text))
})
afterEach(() => {
  out.setSink((text) => process.stdout.write(text))
  removeProject(root)
})

const addEnv = (opts, fake = createFakeCds(root)) =>
  runEnvAdd(createContext({ interactive: false, skipBuild: true, ...opts }, { root }), {
    run: fake.run
  })
const config = () => JSON.parse(read(root, 'package.json')).cds
const tree = () => [...snapshotProject(root).files.entries()].map(([f, c]) => [f, c.toString()])
const added = (fake) => fake.calls.filter((c) => c[0] === 'add' && c[1] !== '--help')

describe('env add — scénarios', () => {
  it('development : SQLite + utilisateurs simulés', async () => {
    const fake = createFakeCds(root)
    await addEnv(
      {
        profile: 'development',
        db: 'sqlite',
        auth: 'mocked',
        user: ['jonathan:dev-only:t1:Admin,Viewer'],
        onlyDeclaredUsers: true
      },
      fake
    )
    expect(added(fake)).toEqual([['add', 'sqlite', '--for', 'development']])
    const { requires } = config()
    expect(requires['[development]'].db).toEqual({
      kind: 'sqlite',
      credentials: { url: ':memory:' }
    })
    expect(requires.auth['[development]']).toEqual({
      kind: 'mocked',
      users: {
        jonathan: { password: 'dev-only', tenant: 't1', roles: ['Admin', 'Viewer'] },
        '*': false
      }
    })
    expect(fake.calls.map((c) => c.slice(0, 2).join(' '))).toContain('env requires.db')
  })

  it('production : HANA + XSUAA (plan, tenant mode)', async () => {
    const fake = createFakeCds(root)
    await addEnv(
      {
        profile: 'production',
        db: 'hana',
        auth: 'xsuaa',
        xsuaaPlan: 'broker',
        tenantMode: 'shared'
      },
      fake
    )
    expect(added(fake)).toEqual([
      ['add', 'hana', '--for', 'production'],
      ['add', 'xsuaa', '--for', 'production', '--plan', 'broker']
    ])
    expect(JSON.parse(read(root, 'xs-security.json'))['tenant-mode']).toBe('shared')
  })

  it('production : IAS + AMS (--for détecté dans l’aide locale)', async () => {
    const fake = createFakeCds(root)
    await addEnv({ profile: 'production', auth: 'ias', ams: true }, fake)
    expect(fake.calls).toContainEqual(['add', 'ams', '--for', 'production'])

    const legacy = createFakeCds(root, { help: 'pas d’option' })
    await addEnv({ profile: 'staging', auth: 'ias', ams: true }, legacy)
    expect(legacy.calls).toContainEqual(['add', 'ams'])
  })

  it('PostgreSQL dans un profil personnalisé', async () => {
    const fake = createFakeCds(root)
    await addEnv({ profile: 'qa-eu', type: 'custom', db: 'postgres' }, fake)
    expect(fake.calls).toContainEqual(['add', 'postgres', '--for', 'qa-eu'])
    expect(read(root, '.cdx/environments.json')).toContain('"qa-eu"')
  })

  it('SQLite fichier : chemin validé', async () => {
    await addEnv({ profile: 'test', db: 'sqlite', sqliteMode: 'file', sqliteFile: 'db.sqlite' })
    expect(config().requires['[test]'].db.credentials.url).toBe('db.sqlite')
  })
})

describe('env add — règles de sécurité', () => {
  const check = (input) => validateSpec(normalizeSpec(input), root)
  const invalid = (input) => check(input).errors.length > 0

  it('H2 est refusé et jamais proposé pour Node.js', () => {
    expect(Object.keys(DATABASES)).not.toContain('h2')
    const { errors } = check({ profile: { name: 'dev' }, database: { kind: 'h2' } })
    expect(errors.join()).toMatch(/Java/)
  })

  it('refuse mocked / basic / dummy et les mock users en production', () => {
    for (const kind of ['mocked', 'basic', 'dummy']) {
      const { errors } = check({ profile: { name: 'production' }, auth: { kind, users: [] } })
      expect(errors.join()).toMatch(/non productifs/)
    }
    const users = [{ id: 'bob', password: 'x' }]
    expect(
      invalid({ profile: { name: 'p', type: 'production' }, auth: { kind: 'mocked', users } })
    ).toBe(true)
  })

  it('SQLite en production bloque, sauf option explicite (avertissement)', () => {
    const base = { profile: { name: 'production' }, database: { kind: 'sqlite' } }
    expect(check(base).errors.join()).toMatch(/SQLite en production/)
    const allowed = check({ ...base, database: { kind: 'sqlite', allowSqliteInProduction: true } })
    expect(allowed.errors).toHaveLength(0)
    expect(allowed.warnings.join()).toMatch(/SQLite en production/)
  })

  it('dummy déclenche un avertissement important', () => {
    const { warnings } = check({ profile: { name: 'dev' }, auth: { kind: 'dummy' } })
    expect(warnings.join()).toMatch(/dummy/)
  })

  it('refuse les injections dans profil, chemins et options', () => {
    for (const name of ['dev; rm -rf /', '../x', 'a b', '--force', '$(id)', '']) {
      expect(invalid({ profile: { name } })).toBe(true)
    }
    for (const file of ['../evil.db', '/etc/passwd', 'C:\\x.db', 'a;b.db']) {
      const sqlite = { mode: 'file', file }
      expect(invalid({ profile: { name: 'dev' }, database: { kind: 'sqlite', sqlite } })).toBe(true)
    }
    expect(invalid({ profile: { name: 'dev' }, data: { out: '../x' } })).toBe(true)
    expect(invalid({ profile: { name: 'dev' }, data: { filter: '$(id);' } })).toBe(true)
    expect(invalid({ profile: { name: 'dev' }, auth: { kind: 'custom', impl: '../x.js' } })).toBe(
      true
    )
  })

  it('aucune commande n’est construite par concaténation de chaîne', async () => {
    const fake = createFakeCds(root)
    await addEnv({ profile: 'dev-1', db: 'sqlite' }, fake)
    fake.calls.forEach((args) => expect(Array.isArray(args)).toBe(true))
  })

  it('aucun secret de plateforme dans les fichiers versionnés', async () => {
    await addEnv({ profile: 'production', db: 'hana', auth: 'xsuaa' })
    await addEnv({ profile: 'qa', db: 'postgres', auth: 'jwt' })
    expect(read(root, 'package.json')).not.toMatch(/password|secret|uaa\.url/i)
    expect(config().requires['[qa]'].db).toBe('postgres')
  })

  it('masque les mots de passe dans les logs, aperçus et erreurs', async () => {
    const fake = createFakeCds(root, { failOn: 'add sqlite' })
    const opts = { profile: 'dev', db: 'sqlite', auth: 'mocked', user: ['bob:dev-only'] }
    await expect(addEnv(opts, fake)).rejects.toThrow(/\*\*\*/)
    expect(silent.join('\n')).not.toContain('dev-only')
    expect(redactText('password: hunter2 secret=abc', ['hunter2'])).toBe('password: *** secret=***')
    expect(redactValue({ credentials: { password: 'p', url: 'u' } })).toEqual({
      credentials: { password: '***', url: 'u' }
    })
  })
})

describe('env add — fiabilité', () => {
  it('conserve la configuration existante et reste idempotent', async () => {
    const original = {
      name: 'x',
      custom: 1,
      dependencies: { '@sap/cds': '*' },
      cds: { requires: { kinds: { a: 1 } }, fiori: { preview: true } }
    }
    write(root, 'package.json', JSON.stringify(original, null, 2))
    const opts = { profile: 'development', db: 'sqlite', auth: 'mocked', user: ['bob:pw:t1:Admin'] }
    await addEnv(opts)
    const first = tree()
    expect(config().fiori).toEqual({ preview: true })
    expect(config().requires.kinds).toEqual({ a: 1 })
    expect(JSON.parse(read(root, 'package.json')).custom).toBe(1)
    await addEnv(opts)
    expect(tree()).toEqual(first)
  })

  it('utilise .cdsrc.json quand il existe', async () => {
    write(root, '.cdsrc.json', JSON.stringify({ requires: { keep: true } }))
    await addEnv({ profile: 'development', auth: 'dummy' })
    const rc = JSON.parse(read(root, '.cdsrc.json'))
    expect(rc.requires.keep).toBe(true)
    expect(rc.requires.auth['[development]']).toEqual({ kind: 'dummy' })
  })

  it('restaure tous les fichiers si une commande échoue', async () => {
    const before = tree()
    const fake = createFakeCds(root, { failOn: 'add xsuaa' })
    const opts = { profile: 'production', db: 'hana', auth: 'xsuaa' }
    await expect(addEnv(opts, fake)).rejects.toThrow(/Commande échouée/)
    expect(tree()).toEqual(before)
    expect(exists(root, 'added-hana.txt')).toBe(false)
  })

  it('restaure si la validation cds env échoue', async () => {
    const before = tree()
    const fake = createFakeCds(root)
    const failing = (args) =>
      args[0] === 'env' ? { ok: false, stdout: '', stderr: 'invalid' } : fake.run(args)
    const ctx = createContext({ interactive: false, profile: 'dev', db: 'sqlite' }, { root })
    await expect(runEnvAdd(ctx, { run: failing })).rejects.toThrow(/Validation échouée/)
    expect(tree()).toEqual(before)
  })

  it('exige une confirmation en cas de conflit, sans rien modifier', async () => {
    await addEnv({ profile: 'dev', auth: 'mocked' })
    const before = tree()
    const basic = { profile: 'dev', auth: 'basic', user: ['bob:pw'] }
    await expect(addEnv(basic)).rejects.toThrow(/annulée/)
    expect(tree()).toEqual(before)
    await addEnv({ ...basic, yes: true })
    expect(config().requires.auth['[dev]'].kind).toBe('basic')
  })

  it('--dry-run n’écrit rien et n’exécute aucune commande cds add', async () => {
    const before = tree()
    const fake = createFakeCds(root)
    await addEnv({ profile: 'dev', db: 'sqlite', dryRun: true }, fake)
    expect(tree()).toEqual(before)
    expect(added(fake)).toHaveLength(0)
  })

  it('les utilisateurs simulés ne créent aucune entité CDS « Users »', async () => {
    const modelFiles = () => tree().filter(([file]) => /[\\/](db|srv)[\\/]/.test(file))
    const before = modelFiles()
    await addEnv({ profile: 'dev', auth: 'mocked', user: ['Users:pw:t1:Admin'] })
    expect(modelFiles()).toEqual(before)
    expect(config().requires.auth['[dev]'].users.Users).toBeDefined()
  })

  it('refuse un projet Java et un dossier non CAP', async () => {
    write(root, 'srv/pom.xml', '<project/>')
    await expect(addEnv({ profile: 'dev' })).rejects.toThrow(/Java/)
    fs.rmSync(path.join(root, 'srv'), { recursive: true })
    await expect(addEnv({ profile: 'dev' })).rejects.toThrow(/racine d’un projet CAP/)
  })

  it('--data traduit les options en cds add data', async () => {
    const fake = createFakeCds(root)
    const opts = {
      profile: 'dev',
      data: true,
      records: '5',
      contentType: 'json',
      filter: 'Prod',
      out: 'db/data',
      keysOnly: true
    }
    await addEnv(opts, fake)
    expect(added(fake)).toContainEqual([
      ...['add', 'data', '--records', '5', '--content-type', 'json'],
      ...['--filter', 'Prod', '--out', 'db/data', '--keys-only']
    ])
  })
})

describe('briques', () => {
  it('découvre les rôles via le CSN (@requires, @restrict), sans pseudo-rôles', () => {
    const csn = {
      definitions: {
        'Admin.Svc': { '@requires': 'authenticated-user' },
        'Admin.Orders': {
          '@restrict': [
            { grant: 'READ', to: 'Viewer' },
            { grant: '*', to: ['Admin', 'any'] }
          ]
        },
        'Admin.Svc.approve': { '@requires': ['Approver'] }
      }
    }
    expect(discoverRoles(csn)).toEqual(['Admin', 'Approver', 'Viewer'])
  })

  it('snapshot / restore rétablit contenus, fichiers supprimés et créés', () => {
    const snap = snapshotProject(root)
    write(root, 'new/file.txt', 'x')
    write(root, 'package.json', '{}')
    fs.rmSync(path.join(root, 'db'), { recursive: true })
    restoreProject(snap)
    expect(exists(root, 'new')).toBe(false)
    expect(exists(root, 'db')).toBe(true)
    expect(read(root, 'package.json')).toContain('fixture-cap')
  })

  it('régénère xs-security.json depuis cds compile --to xsuaa en fusionnant l’existant', () => {
    const existing = { xsappname: 'mine', scopes: [{ name: '$XSAPPNAME.a' }] }
    write(root, 'xs-security.json', JSON.stringify(existing))
    const generated = {
      scopes: [{ name: '$XSAPPNAME.a' }, { name: '$XSAPPNAME.b' }],
      'role-templates': [{ name: 'b' }]
    }
    const run = () => ({ ok: true, stdout: JSON.stringify(generated), stderr: '' })
    expect(regenerateXsuaa(root, run)).toBe(true)
    const merged = JSON.parse(read(root, 'xs-security.json'))
    expect(merged.xsappname).toBe('mine')
    expect(merged.scopes.map((s) => s.name)).toEqual(['$XSAPPNAME.a', '$XSAPPNAME.b'])
    expect(regenerateXsuaa(root, run)).toBe(false)
  })

  it('assistant en 5 étapes (prompter simulé) : H2 absent, rôles proposés', async () => {
    const seen = {}
    const answers = ['dev', 'Dev', '', 'bob', 't1', 'Lead', 'Country=FR,DE', 'f1', '']
    const fixed = {
      'Type de profil': 'development',
      'Base de données': 'sqlite',
      SQLite: 'memory',
      Authentification: 'mocked'
    }
    const prompter = {
      interactive: true,
      select: async (message, choices, def) => {
        seen[message] = choices
        return fixed[message] ?? def
      },
      confirm: async () => false,
      checkbox: async (message, choices) => {
        seen[message] = choices
        return ['Admin']
      },
      input: async (message, def) => {
        const value = answers.shift()
        return value === undefined ? (def ?? '') : value
      }
    }
    const ctx = createContext({}, { root, prompter })
    const spec = await runWizard(ctx, normalizeSpec({}), { roles: ['Admin', 'Viewer'] })
    expect(JSON.stringify(seen['Base de données'])).not.toMatch(/h2/i)
    expect(seen['Rôles CAP']).toEqual(['Admin', 'Viewer'])
    expect(spec.auth.users[0]).toMatchObject({
      id: 'bob',
      roles: ['Admin', 'Lead'],
      attr: { Country: ['FR', 'DE'] }
    })
    expect(parseAttributes('A=1;B=x,y')).toEqual({ A: ['1'], B: ['x', 'y'] })
  })
})

describe('env add — vrai cds-dk', () => {
  const args = [
    ...['env', 'add', '--profile', 'development', '--db', 'sqlite', '--auth', 'mocked'],
    ...['--user', 'jonathan:dev-only:t1:Admin', '--only-declared-users', '--skip-build']
  ]

  it('development SQLite + mocked : cds env valide la configuration, 2e passage identique', async () => {
    const result = await runCli(root, args)
    expect(result.stdout).toContain('requires.auth : mocked')
    expect(result.stdout).not.toContain('dev-only')
    expect(result.status).toBe(0)
    expect(config().requires.auth['[development]'].users['*']).toBe(false)
    const first = tree()
    await runCli(root, args)
    expect(tree()).toEqual(first)
  }, 120000)
})
