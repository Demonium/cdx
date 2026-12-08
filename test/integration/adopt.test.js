const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createProject, removeProject, runCli, read, exists, write } = require('../helpers/project')

const CJS_HANDLER =
  "const cds = require('@sap/cds')\nmodule.exports = cds.service.impl(function () {})\n"
const ESM_HANDLER = "import cds from '@sap/cds'\nexport default cds.service.impl(function () {})\n"

/** Empreinte de tous les fichiers hors `.cdx/` : prouve que le code métier est intact. */
function hashUserFiles(root) {
  const hashes = {}
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!['.cdx', 'node_modules'].includes(entry.name)) visit(full)
      } else {
        hashes[path.relative(root, full)] = crypto
          .createHash('sha256')
          .update(fs.readFileSync(full))
          .digest('hex')
      }
    }
  }
  visit(root)
  return hashes
}

function setModuleType(root, type) {
  const pkg = JSON.parse(read(root, 'package.json'))
  if (type) pkg.type = type
  else delete pkg.type
  write(root, 'package.json', JSON.stringify(pkg, null, 2))
}

describe('cdx adopt', () => {
  const roots = []
  const project = () => roots[roots.push(createProject('adopt')) - 1]
  afterAll(() => roots.forEach(removeProject))

  it('adopte un projet CommonJS sans toucher au code métier (test 31)', async () => {
    const root = project()
    setModuleType(root, null)
    write(root, 'srv/custom/custom.js', CJS_HANDLER)
    const before = hashUserFiles(root)
    const { status } = await runCli(root, ['adopt'])
    expect(status).toBe(0)
    expect(hashUserFiles(root)).toEqual(before)
    const adoption = JSON.parse(read(root, '.cdx/adoption.json'))
    expect(adoption.module).toBe('cjs')
    expect(adoption.files.find((file) => file.path === 'srv/custom/custom.js').ownership).toBe(
      'external'
    )
  })

  it('adopte un projet ESM en conservant import/export (test 32)', async () => {
    const root = project()
    setModuleType(root, 'module')
    write(root, 'srv/custom/custom.js', ESM_HANDLER)
    const before = hashUserFiles(root)
    const { status } = await runCli(root, ['adopt'])
    expect(status).toBe(0)
    expect(hashUserFiles(root)).toEqual(before)
    expect(JSON.parse(read(root, '.cdx/adoption.json')).module).toBe('esm')
    expect(read(root, 'srv/custom/custom.js')).toBe(ESM_HANDLER)
  })

  it('refuse un projet mixte avec diagnostic, sans rien écrire (test 33)', async () => {
    const root = project()
    setModuleType(root, null)
    write(root, 'srv/a.js', CJS_HANDLER)
    write(root, 'srv/b.mjs', ESM_HANDLER)
    const before = hashUserFiles(root)
    const { status, stdout } = await runCli(root, ['adopt'])
    expect(status).not.toBe(0)
    expect(stdout).toMatch(/mixte/)
    expect(exists(root, '.cdx/adoption.json')).toBe(false)
    expect(hashUserFiles(root)).toEqual(before)
  })

  it('signale un fichier ambigu (ESM dans un package CommonJS)', async () => {
    const root = project()
    setModuleType(root, null)
    write(root, 'srv/a.js', ESM_HANDLER)
    const { status, stdout } = await runCli(root, ['adopt'])
    expect(status).not.toBe(0)
    expect(stdout).toMatch(/srv\/a\.js : syntaxe ESM dans un module CommonJS/)
  })

  it('ignore .ejs comme signal de module (test 34)', async () => {
    const root = project()
    setModuleType(root, null)
    write(root, 'srv/view.ejs', '<%= import.meta.url %>')
    write(root, 'srv/a.js', CJS_HANDLER)
    expect((await runCli(root, ['adopt'])).status).toBe(0)
    const adoption = JSON.parse(read(root, '.cdx/adoption.json'))
    expect(adoption.module).toBe('cjs')
    expect(adoption.templates).toEqual(['srv/view.ejs'])
  })

  it('est idempotent : seconde exécution sans changement (test 40)', async () => {
    const root = project()
    write(root, 'srv/custom/custom.js', CJS_HANDLER)
    await runCli(root, ['adopt'])
    const first = read(root, '.cdx/adoption.json')
    const { stdout } = await runCli(root, ['adopt'])
    expect(read(root, '.cdx/adoption.json')).toBe(first)
    expect(stdout).toMatch(/\(unchanged\)/)
  })

  it('refuse un dossier qui n’est pas un projet CAP (test 3)', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'not-cap-'))
    roots.push(root)
    write(root, 'package.json', '{"name":"x"}')
    const { status } = await runCli(root, ['adopt'])
    expect(status).not.toBe(0)
    expect(exists(root, '.cdx/adoption.json')).toBe(false)
  })

  it('--dry-run n’écrit rien', async () => {
    const root = project()
    await runCli(root, ['adopt', '--dry-run'])
    expect(exists(root, '.cdx/adoption.json')).toBe(false)
  })
})
