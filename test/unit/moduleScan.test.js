const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { scanModules } = require('../../src/core/moduleScan')
const { analyzeSyntax } = require('../../src/core/syntax')
const { write } = require('../helpers/project')

const CJS_HANDLER =
  "const cds = require('@sap/cds')\nmodule.exports = cds.service.impl(function () {})\n"
const ESM_HANDLER = "import cds from '@sap/cds'\nexport default cds.service.impl(function () {})\n"

function makeProject(type) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-scan-'))
  write(root, 'package.json', JSON.stringify(type ? { name: 'p', type } : { name: 'p' }))
  fs.mkdirSync(path.join(root, 'db'))
  return root
}

describe('analyzeSyntax', () => {
  it('distingue ESM, CommonJS, mélange et code neutre', () => {
    expect(analyzeSyntax(ESM_HANDLER).syntax).toBe('esm')
    expect(analyzeSyntax(CJS_HANDLER).syntax).toBe('cjs')
    expect(analyzeSyntax('const a = 1\n').syntax).toBe('neutral')
    expect(analyzeSyntax("import a from 'a'\nmodule.exports = a\n").syntax).toBe('both')
    expect(analyzeSyntax('const = ;').syntax).toBe('unparsable')
  })
})

describe('scanModules', () => {
  const roots = []
  const project = (type) => roots[roots.push(makeProject(type)) - 1]
  afterAll(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })))

  it('reconnaît un projet CommonJS (test 31)', () => {
    const root = project()
    write(root, 'srv/catalog.js', CJS_HANDLER)
    expect(scanModules(root).kind).toBe('cjs')
  })

  it('reconnaît un projet ESM (test 32)', () => {
    const root = project('module')
    write(root, 'srv/catalog.js', ESM_HANDLER)
    expect(scanModules(root).kind).toBe('esm')
  })

  it('signale un projet mixte via .mjs / .cjs (test 33)', () => {
    const root = project('module')
    write(root, 'srv/a.js', ESM_HANDLER)
    write(root, 'srv/b.cjs', CJS_HANDLER)
    expect(scanModules(root).kind).toBe('mixed')
  })

  it('signale un fichier dont la syntaxe contredit son type (test 33)', () => {
    const root = project()
    write(root, 'srv/a.js', ESM_HANDLER)
    const result = scanModules(root)
    expect(result.kind).toBe('ambiguous')
    expect(result.files[0].conflict).toMatch(/ESM dans un module CommonJS/)
  })

  it('traite exports.x seul comme du CommonJS, mais pas un __dirname déclaré localement', () => {
    expect(analyzeSyntax('exports.x = 1\n').syntax).toBe('cjs')
    expect(analyzeSyntax('const __dirname = import.meta.dirname\n').syntax).toBe('esm')
  })

  it('utilise le package.json le plus proche', () => {
    const root = project()
    write(root, 'srv/pkg/package.json', '{"type":"module"}')
    write(root, 'srv/pkg/a.js', ESM_HANDLER)
    write(root, 'srv/b.js', CJS_HANDLER)
    expect(scanModules(root).kind).toBe('mixed')
  })

  it('traite .ejs comme template, jamais comme signal de module (test 34)', () => {
    const root = project()
    write(root, 'srv/view.ejs', '<%= import.meta.url %> export default <%- x %>')
    write(root, 'srv/a.js', CJS_HANDLER)
    const result = scanModules(root)
    expect(result.templates).toEqual(['srv/view.ejs'])
    expect(result.kind).toBe('cjs')
    expect(result.files.map((file) => file.path)).toEqual(['srv/a.js'])
  })

  it('ignore app/ (UI5 AMD), gen/ et node_modules', () => {
    const root = project()
    write(root, 'srv/a.js', CJS_HANDLER)
    write(
      root,
      'app/webapp/Component.js',
      "sap.ui.define(['sap/ui/core/UIComponent'], function () {})"
    )
    write(root, 'gen/srv/x.js', ESM_HANDLER)
    expect(scanModules(root).files.map((file) => file.path)).toEqual(['srv/a.js'])
  })

  it('ne modifie aucun fichier (lecture seule)', () => {
    const root = project()
    write(root, 'srv/a.js', CJS_HANDLER)
    const before = fs.readFileSync(path.join(root, 'srv/a.js'), 'utf8')
    scanModules(root)
    expect(fs.readFileSync(path.join(root, 'srv/a.js'), 'utf8')).toBe(before)
  })
})
