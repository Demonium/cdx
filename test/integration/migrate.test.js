const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { createContext } = require('../../src/context')
const { runMigrate, BACKUP_DIR } = require('../../src/commands/migrate')
const { scanModules } = require('../../src/core/moduleScan')
const {
  createProject,
  removeProject,
  runCli,
  read,
  exists,
  write,
  FEATURE_ARGS
} = require('../helpers/project')

const HANDLER = [
  "const cds = require('@sap/cds')",
  "const { helper } = require('./lib/helper')",
  "const dir = require('node:path').join(__dirname, 'x')",
  'module.exports = cds.service.impl(function () {',
  '  this.on("ping", () => helper(dir))',
  '})',
  ''
].join('\n')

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

function stripModuleType(root) {
  const pkg = JSON.parse(read(root, 'package.json'))
  delete pkg.type
  write(root, 'package.json', JSON.stringify(pkg, null, 2))
}

function cjsProject() {
  const root = createProject('migrate')
  stripModuleType(root)
  write(root, 'srv/custom/lib/helper.js', 'module.exports = { helper: (d) => d }\n')
  write(root, 'srv/custom/handler.js', HANDLER)
  return root
}

describe('cdx migrate --to esm', () => {
  const roots = []
  const project = () => roots[roots.push(cjsProject()) - 1]
  afterAll(() => roots.forEach(removeProject))

  it('migre le code personnalisé, sauvegarde les originaux et valide (test 39)', async () => {
    const root = project()
    const original = read(root, 'srv/custom/handler.js')
    const { status, stdout } = await runCli(root, ['migrate', '--to', 'esm'])
    expect(status).toBe(0)
    expect(stdout).toContain('migré(s)')
    expect(JSON.parse(read(root, 'package.json')).type).toBe('module')
    const migrated = read(root, 'srv/custom/handler.js')
    expect(migrated).toContain("import cds from '@sap/cds'")
    expect(migrated).toContain('export default cds.service.impl')
    expect(migrated).toContain('const __dirname = import.meta.dirname')
    expect(read(root, `${BACKUP_DIR}/srv/custom/handler.js.bak`)).toBe(original)
    expect(scanModules(root).kind).toBe('esm')
  })

  it('--dry-run montre le diff sans rien écrire', async () => {
    const root = project()
    const before = hashAll(root)
    const { status, stdout } = await runCli(root, ['migrate', '--dry-run'])
    expect(status).toBe(0)
    expect(stdout).toContain('+ import cds')
    expect(hashAll(root)).toEqual(before)
  })

  it('est idempotent : la seconde exécution ne change rien (test 40)', async () => {
    const root = project()
    await runCli(root, ['migrate'])
    const after = hashAll(root)
    const second = await runCli(root, ['migrate'])
    expect(second.status).toBe(0)
    expect(second.stdout).toContain('Déjà en ESM')
    expect(hashAll(root)).toEqual(after)
  })

  it('refuse une construction non gérée sans rien modifier', async () => {
    const root = project()
    write(root, 'srv/custom/bad.js', 'exports.x = 1\n')
    const before = hashAll(root)
    const { status, stdout } = await runCli(root, ['migrate'])
    expect(status).toBe(3)
    expect(stdout).toContain('srv/custom/bad.js:1')
    expect(hashAll(root)).toEqual(before)
  })

  it('restaure octet pour octet si la validation échoue (rollback)', async () => {
    const root = project()
    const before = hashAll(root)
    const ctx = createContext({}, { root })
    await expect(runMigrate(ctx, { validators: [() => 'échec simulé'] })).rejects.toThrow(
      /Validation échouée : échec simulé/
    )
    expect(hashAll(root)).toEqual(before)
    expect(exists(root, BACKUP_DIR)).toBe(false)
    expect(exists(root, '.cdx')).toBe(false)
  })

  it('migre le code généré par cdx et recompile le CDS', async () => {
    const root = createProject('migrate-gen')
    roots.push(root)
    stripModuleType(root)
    expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)
    // Active le validateur de chargement réel (import() des modules migrés avec @sap/cds).
    const link = path.join(root, 'node_modules')
    fs.symlinkSync(path.join(__dirname, '..', '..', 'node_modules'), link, 'junction')
    let result
    try {
      result = await runCli(root, ['migrate'])
    } finally {
      fs.unlinkSync(link) // jamais de rm récursif au travers de la jonction
    }
    const { status, stdout } = result
    expect(stdout).toContain('migré(s)')
    expect(status).toBe(0)
    expect(read(root, 'src/domain/Product.js')).toMatch(/export default class|export /)
    expect(scanModules(root).kind).toBe('esm')
  })
})
