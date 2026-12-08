const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const acorn = require('acorn')
const { cjsToEsm } = require('../../src/migrate/cjsToEsm')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cjs2esm-'))
fs.writeFileSync(path.join(dir, 'helper.js'), 'module.exports = {}')
fs.mkdirSync(path.join(dir, 'lib'))
fs.writeFileSync(path.join(dir, 'lib', 'index.js'), 'module.exports = {}')
fs.writeFileSync(path.join(dir, 'data.json'), '{}')
const FILE = path.join(dir, 'handler.js')

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

const convert = (source) => cjsToEsm(source, FILE)
const isValidModule = (source) =>
  Boolean(acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module' }))

describe('cjsToEsm', () => {
  it('convertit un handler CAP classique', () => {
    const result = convert(
      "const cds = require('@sap/cds')\nmodule.exports = cds.service.impl(function () {})\n"
    )
    expect(result.errors).toEqual([])
    expect(result.source).toBe(
      "import cds from '@sap/cds'\nexport default cds.service.impl(function () {})\n"
    )
    expect(isValidModule(result.source)).toBe(true)
  })

  it('importe les builtins nommés et déstructure les paquets via un défaut', () => {
    const { source, errors } = convert(
      "const { readFileSync } = require('node:fs')\nconst { Books: B, Authors } = require('./helper')\n"
    )
    expect(errors).toEqual([])
    expect(source).toContain("import { readFileSync } from 'node:fs'")
    expect(source).toContain("import __cjs0 from './helper.js'")
    expect(source).toContain('const { Books: B, Authors } = __cjs0')
    expect(isValidModule(source)).toBe(true)
  })

  it('gère require().propriété, require seul et répertoire index', () => {
    const { source, errors } = convert(
      "const x = require('lodash').get\nrequire('./lib')\nconst y = require('./lib')\n"
    )
    expect(errors).toEqual([])
    expect(source).toContain("import __cjs0 from 'lodash'\nconst x = __cjs0.get")
    expect(source).toContain("import './lib/index.js'")
    expect(source).toContain("import y from './lib/index.js'")
  })

  it('gère les appels chaînés sur require()', () => {
    const { source, errors } = convert("const d = require('node:path').join('a', 'b')\n")
    expect(errors).toEqual([])
    expect(source).toBe("import __cjs0 from 'node:path'\nconst d = __cjs0.join('a', 'b')\n")
  })

  it('exporte un objet d’identifiants en nommé et par défaut', () => {
    const { source } = convert('const a = 1\nconst b = 2\nmodule.exports = { a, b }\n')
    expect(source).toContain('export { a, b }\nexport default { a, b }')
    expect(isValidModule(source)).toBe(true)
  })

  it('remplace __dirname et __filename', () => {
    const { source, errors } = convert("const p = require('node:path')\nconst d = __dirname\n")
    expect(errors).toEqual([])
    expect(source).toContain('const __dirname = import.meta.dirname')
    expect(isValidModule(source)).toBe(true)
  })

  it.each([
    ['exports.x = 1', /exports/],
    ['module.exports.x = 1', /module/],
    ["function f() { return require('x') }", /require/],
    ["const p = require.resolve('x')", /require/],
    ["const d = require('./data.json')", /JSON/],
    ["const m = require('./absent')", /introuvable/],
    ['module.exports = 1\nmodule.exports = 2', /plusieurs fois/]
  ])('refuse sans rien convertir : %s', (code, reason) => {
    const result = convert(code)
    expect(result.changed).toBe(false)
    expect(result.source).toBe(code)
    expect(result.errors[0].reason).toMatch(reason)
    expect(result.errors[0].line).toBeGreaterThan(0)
  })
})
