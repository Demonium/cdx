const fs = require('node:fs')
const path = require('node:path')
const { cjsToEsm } = require('./cjsToEsm')

const SCOPE_DIRS = ['srv/', 'src/', 'db/', 'test/']
const ROOT_CONFIG = /^(\.|.*\.config\.|.*rc\.)/

/** Dans le périmètre : srv/, src/, db/ et les .js racine (hors fichiers de configuration d'outils). */
function inScope(file) {
  if (file.typescript || !file.path.endsWith('.js')) return false
  if (SCOPE_DIRS.some((dir) => file.path.startsWith(dir))) return true
  return !file.path.includes('/') && !ROOT_CONFIG.test(file.path)
}

function planFile(root, file) {
  if (file.syntax === 'both') {
    return { errors: [{ path: file.path, line: 1, reason: 'mélange import/export et require' }] }
  }
  if (file.syntax === 'unparsable') {
    return { errors: [{ path: file.path, line: 1, reason: 'syntaxe illisible' }] }
  }
  if (file.syntax !== 'cjs') return { errors: [] }
  const absolute = path.join(root, file.path)
  const before = fs.readFileSync(absolute, 'utf8')
  const result = cjsToEsm(before, absolute)
  if (result.errors.length > 0) {
    return { errors: result.errors.map((error) => ({ path: file.path, ...error })) }
  }
  return { errors: [], target: { path: file.path, before, after: result.source } }
}

/**
 * Prépare la migration CommonJS → ESM sans rien écrire.
 * @returns {{ targets: { path: string, before: string, after: string }[], errors: object[] }}
 */
function planEsm(root, project) {
  const plans = project.files.filter(inScope).map((file) => planFile(root, file))
  return {
    targets: plans.map((plan) => plan.target).filter(Boolean),
    errors: plans.flatMap((plan) => plan.errors)
  }
}

/** Change `package.json` : `"type": "module"` (indentation et fin de ligne conservées). */
function planPackage(root) {
  const file = path.join(root, 'package.json')
  const before = fs.readFileSync(file, 'utf8')
  const pkg = JSON.parse(before)
  if (pkg.type === 'module') return null
  const indent = /^(\s+)"/m.exec(before)?.[1] ?? 2
  const after = JSON.stringify({ ...pkg, type: 'module' }, null, indent)
  return { path: 'package.json', before, after: before.endsWith('\n') ? `${after}\n` : after }
}

module.exports = { planEsm, planPackage }
