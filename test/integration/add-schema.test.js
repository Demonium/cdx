const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createContext } = require('../../src/context')
const { runAddSchema } = require('../../src/commands/schema')
const { compileCds } = require('../../src/core/cdsRunner')
const { checkSchemas } = require('../../src/schema/inspect')
const {
  createProject,
  removeProject,
  runCli,
  read,
  exists,
  write,
  hashTree
} = require('../helpers/project')

/** Prompter scripté : consomme les réponses dans l'ordre des questions posées. */
class ScriptedPrompter {
  constructor(answers) {
    this.interactive = true
    this.answers = [...answers]
  }

  next(message) {
    if (this.answers.length === 0) throw new Error(`Réponse manquante pour : ${message}`)
    return this.answers.shift()
  }

  confirm(message) {
    return Promise.resolve(this.next(message))
  }

  select(message) {
    return Promise.resolve(this.next(message))
  }

  input(message) {
    return Promise.resolve(this.next(message))
  }
}

const NS = 'com.acme.orders'
const manifest = (root) => JSON.parse(read(root, '.cdx/manifest.json'))
const runJson = async (root, args) => JSON.parse((await runCli(root, [...args, '--json'])).stdout)
const SCHEMA = (ns, entity = '') =>
  `namespace ${ns};\n${entity ? `\nentity ${entity} { key ID : UUID; }\n` : ''}`

describe('add schema', () => {
  let root
  beforeEach(() => {
    root = createProject('schema')
    fs.rmSync(path.join(root, 'db/schema.cds'))
  })
  afterEach(() => removeProject(root))

  const add = (...args) => runCli(root, ['add', 'schema', ...args])

  it('crée db/schema.cds (test 1) et l’enregistre au manifeste (test 23)', async () => {
    expect((await add('--namespace', NS)).status).toBe(0)
    expect(read(root, 'db/schema.cds')).toContain(`namespace ${NS};`)
    expect(manifest(root).schemas['db/schema.cds']).toEqual({
      namespace: NS,
      status: 'managed',
      index: null
    })
    expect(compileCds(root)).toMatchObject({ ok: true })
  })

  it('crée un fichier nommé db/orders.cds (test 2)', async () => {
    expect((await add('orders', '--namespace', NS)).status).toBe(0)
    expect(exists(root, 'db/orders.cds')).toBe(true)
    expect(exists(root, 'db/schema.cds')).toBe(false)
  })

  it('importe cuid et managed sur demande (test 6)', async () => {
    await add('orders', '--namespace', NS, '--with-common-aspects')
    expect(read(root, 'db/orders.cds')).toContain("using { cuid, managed } from '@sap/cds/common';")
    expect(compileCds(root)).toMatchObject({ ok: true })
  })

  describe('interactif', () => {
    const ask = async (answers, name = 'orders') => {
      const prompter = new ScriptedPrompter(answers)
      const ctx = createContext({ interactive: true }, { root, prompter })
      return runAddSchema(ctx, name)
    }

    beforeEach(() => {
      write(root, 'db/a.cds', SCHEMA('a.one'))
      write(root, 'db/b.cds', SCHEMA('b.two'))
    })

    it('choisit parmi plusieurs namespaces (test 4)', async () => {
      const result = await ask(['b.two', false, true])
      expect(result.namespace).toBe('b.two')
      expect(read(root, 'db/orders.cds')).toContain('namespace b.two;')
    })

    it('crée un nouveau namespace (test 5)', async () => {
      await ask(['__new__', 'com.acme.fresh', true, true])
      const content = read(root, 'db/orders.cds')
      expect(content).toContain('namespace com.acme.fresh;')
      expect(content).toContain("using { cuid, managed } from '@sap/cds/common';")
    })

    it('annule proprement sans rien écrire', async () => {
      const before = hashTree(root)
      await expect(ask(['a.one', false, false])).rejects.toThrow(/annulée/)
      expect(hashTree(root)).toEqual(before)
    })
  })

  describe('index', () => {
    beforeEach(() => write(root, 'db/a.cds', SCHEMA('a.one')))

    it('crée db/index.cds amorcé avec les fichiers existants (test 7)', async () => {
      expect((await add('orders', '--namespace', NS, '--index', 'db/index.cds')).status).toBe(0)
      const index = read(root, 'db/index.cds')
      expect(index).toContain("using from './a';")
      expect(index).toContain("using from './orders';")
      expect(compileCds(root)).toMatchObject({ ok: true })
      expect(manifest(root).schemas['db/orders.cds'].index).toBe('db/index.cds')
    })

    it('met à jour un index existant sans perdre les commentaires (test 8)', async () => {
      write(root, 'db/index.cds', "// mon commentaire\nusing from './a';\n/* bloc */\n")
      await add('orders', '--namespace', NS)
      const index = read(root, 'db/index.cds')
      expect(index).toContain('// mon commentaire')
      expect(index).toContain('/* bloc */')
      expect(index).toContain("using from './orders';")
    })

    it('n’ajoute jamais de doublon dans l’index (test 9)', async () => {
      write(root, 'db/index.cds', "using from './a';\n")
      await add('orders', '--namespace', NS)
      await add('orders', '--namespace', NS)
      expect(read(root, 'db/index.cds').match(/using from '\.\/orders'/g)).toHaveLength(1)
    })

    it('--no-update-index ne touche pas à l’index', async () => {
      write(root, 'db/index.cds', "using from './a';\n")
      await add('orders', '--namespace', NS, '--no-update-index')
      expect(read(root, 'db/index.cds')).toBe("using from './a';\n")
    })

    it('chaîne l’index pour un schéma en sous-dossier', async () => {
      await add('--file', 'db/orders/orders.cds', '--namespace', NS)
      expect(read(root, 'db/orders/index.cds')).toContain("using from './orders';")
      expect(read(root, 'db/index.cds')).toContain("using from './orders'")
      expect(read(root, 'db/index.cds')).toContain("using from './a';")
      expect(compileCds(root)).toMatchObject({ ok: true })
    })
  })

  it('est idempotent à la seconde exécution (test 10)', async () => {
    write(root, 'db/index.cds', '')
    await add('orders', '--namespace', NS, '--with-common-aspects')
    const before = hashTree(root)
    const second = await add('orders', '--namespace', NS, '--with-common-aspects')
    expect(second.status).toBe(0)
    expect(hashTree(root)).toEqual(before)
  })

  it('refuse un conflit de namespace dans un fichier existant (test 11)', async () => {
    write(root, 'db/orders.cds', SCHEMA('a.b', 'Orders'))
    const before = hashTree(root)
    const { status, stdout } = await add('orders', '--namespace', 'c.d')
    expect(status).not.toBe(0)
    expect(stdout).toContain('NAMESPACE_CONFLICT')
    expect(hashTree(root)).toEqual(before)
  })

  it('n’écrase jamais le code personnalisé (test 12)', async () => {
    const custom = 'entity Orders { key ID : UUID; total : Decimal(9,2); }\n'
    write(root, 'db/orders.cds', custom)
    const { status, stdout } = await add('orders', '--namespace', NS)
    expect(status).not.toBe(0)
    expect(stdout).toContain('WOULD_RENAME_ENTITIES')
    expect(read(root, 'db/orders.cds')).toBe(custom)
    expect((await add('orders', '--namespace', NS, '--force')).status).toBe(0)
    expect(read(root, 'db/orders.cds')).toContain('total : Decimal(9,2)')
    expect(read(root, 'db/orders.cds.bak')).toBe(custom)
  })

  it('--dry-run n’écrit absolument rien (test 13)', async () => {
    write(root, 'db/index.cds', '')
    const before = hashTree(root)
    const { status, stdout } = await add('orders', '--namespace', NS, '--dry-run')
    expect(status).toBe(0)
    expect(stdout).toContain('--dry-run')
    expect(hashTree(root)).toEqual(before)
  })

  it('produit une sortie --json stable et exclusive (test 14)', async () => {
    const first = await runCli(root, ['add', 'schema', 'orders', '--namespace', NS, '--json'])
    const result = JSON.parse(first.stdout)
    expect(Object.keys(result)).toEqual([
      'schemaFile',
      'namespace',
      'indexFile',
      'dryRun',
      'compiled',
      'operations',
      'diagnostics'
    ])
    expect(result).toMatchObject({ schemaFile: 'db/orders.cds', compiled: true, dryRun: false })
    const other = createProject('schema-json')
    fs.rmSync(path.join(other, 'db/schema.cds'))
    const again = await runCli(other, ['add', 'schema', 'orders', '--namespace', NS, '--json'])
    removeProject(other)
    expect(again.stdout).toBe(first.stdout)
  })

  it('renvoie une erreur JSON exploitable avec un code de sortie non nul', async () => {
    write(root, 'db/orders.cds', SCHEMA('a.b'))
    const args = ['add', 'schema', 'orders', '--namespace', 'c.d', '--json']
    const { status, stdout } = await runCli(root, args)
    expect(status).not.toBe(0)
    expect(JSON.parse(stdout).error).toContain('NAMESPACE_CONFLICT')
  })

  it('refuse un dossier qui n’est pas un projet CAP (test 15)', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'not-cap-'))
    write(plain, 'package.json', '{"name":"x"}')
    const { status } = await runCli(plain, ['add', 'schema', 'orders'])
    expect(status).not.toBe(0)
    expect(exists(plain, 'db')).toBe(false)
    fs.rmSync(plain, { recursive: true, force: true })
  })

  it.each(['../evil.cds', 'db/../evil.cds', '/tmp/evil.cds', 'srv/evil.cds'])(
    'refuse le chemin hors périmètre %s (test 16)',
    async (file) => {
      const before = hashTree(root)
      const { status } = await add('--file', file, '--namespace', NS)
      expect(status).not.toBe(0)
      expect(hashTree(root)).toEqual(before)
    }
  )

  it('restaure l’état initial si la compilation échoue (test 17)', async () => {
    write(root, 'db/broken.cds', 'entity {\n')
    const before = hashTree(root)
    const { status, stdout } = await add('orders', '--namespace', NS)
    expect(status).not.toBe(0)
    expect(stdout).toContain('état initial restauré')
    expect(hashTree(root)).toEqual(before)
  })

  it('compile avec CAP après création (test 18)', async () => {
    await add('orders', '--namespace', NS, '--with-common-aspects')
    expect(compileCds(root)).toMatchObject({ ok: true })
  })

  const esmPackage = '{"name":"x","type":"module","dependencies":{"@sap/cds":"*"}}'
  const strictTs = '{"compilerOptions":{"strict":true,"module":"NodeNext"}}'
  describe.each([
    ['Java (test 19)', (r) => write(r, 'pom.xml', '<project/>\n'), 'java'],
    ['Node.js CommonJS (test 20)', () => {}, 'node'],
    ['Node.js ESM (test 21)', (r) => write(r, 'package.json', esmPackage), 'node'],
    [
      'TypeScript strict (test 22)',
      (r) => {
        write(r, 'tsconfig.json', strictTs)
        write(r, 'srv/service.ts', 'export const x: number = 1\n')
      },
      'node'
    ]
  ])('projet %s', (label, setup, runtime) => {
    it('crée le schéma sans toucher au code applicatif', async () => {
      setup(root)
      write(root, 'srv/custom.js', "module.exports = 'intact'\n")
      const before = hashTree(root)
      expect((await add('orders', '--namespace', NS)).status).toBe(0)
      const after = hashTree(root)
      Object.keys(before)
        .filter((file) => !file.startsWith('.cdx') && file !== 'db/orders.cds')
        .forEach((file) => expect(after[file]).toBe(before[file]))
      expect(compileCds(root)).toMatchObject({ ok: true })
      expect((await runJson(root, ['analyze'])).runtime).toBe(runtime)
    })
  })

  it('reste compatible avec add entity --schema et generate from-entity (test 24)', async () => {
    await add('orders', '--namespace', NS, '--with-common-aspects')
    const entity = [
      'add',
      'entity',
      'Order',
      '--schema',
      'db/orders.cds',
      '--namespace',
      NS,
      '--fields',
      'number:String(10):required',
      '--aspects',
      'cuid,managed',
      '--no-codegen'
    ]
    expect((await runCli(root, entity)).status).toBe(0)
    expect(read(root, 'db/orders.cds')).toContain('entity Orders')
    expect((await runCli(root, ['add', 'from-entity', `${NS}.Orders`, '--yes'])).status).toBe(0)
    expect(exists(root, 'src/domain/Order.js')).toBe(true)
    expect(manifest(root).schemas['db/orders.cds'].status).toBe('managed')
  })
})

describe('analyze et doctor', () => {
  let root
  beforeEach(() => {
    root = createProject('schema-analyze')
  })
  afterEach(() => removeProject(root))

  it('analyze liste schémas, namespaces, statut et accessibilité', async () => {
    await runCli(root, ['add', 'schema', 'orders', '--namespace', NS])
    const report = await runJson(root, ['analyze'])
    expect(report.namespaces).toEqual([NS, 'training.catalog'])
    const orders = report.schemas.find((s) => s.file === 'db/orders.cds')
    expect(orders).toMatchObject({ status: 'managed', reachable: 'implicit', entities: [] })
    expect(report.schemas.find((s) => s.file === 'db/schema.cds').status).toBe('custom')
  })

  it('doctor détecte un schéma disparu ou un fichier non chargé', async () => {
    await runCli(root, ['add', 'schema', 'orders', '--namespace', NS])
    expect((await checkSchemas(root)).every((check) => check.ok)).toBe(true)
    fs.rmSync(path.join(root, 'db/orders.cds'))
    const gone = (await checkSchemas(root)).filter((c) => !c.ok)
    expect(gone[0].label).toMatch(/absent de db/)
    write(root, 'db/index.cds', "using from './schema';\n")
    write(root, 'db/hidden.cds', 'namespace hidden;\n')
    const orphans = (await checkSchemas(root)).filter((c) => !c.ok).map((c) => c.label)
    expect(orphans.join('\n')).toMatch(/hidden\.cds n'est référencé par aucun index/)
  })

  it('affiche l’aide complète de add schema', () => {
    const { buildProgram } = require('../../src/cli')
    const add = buildProgram().commands.find((c) => c.name() === 'add')
    const help = add.commands.find((c) => c.name() === 'schema').helpInformation()
    const options = ['--file', '--namespace', '--with-common-aspects', '--index']
    options.concat(['--no-update-index', '--force', '--dry-run', '--json'])
    for (const option of options.concat(['--no-update-index', '--force', '--dry-run', '--json'])) {
      expect(help).toContain(option)
    }
  })
})
