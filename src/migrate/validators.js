const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')
const { scanModules } = require('../core/moduleScan')
const { compileCds } = require('../core/cdsRunner')

const LOAD_TIMEOUT_MS = 60000
/** Fichiers de test (test/, tests/, *.test.js) : valides seulement sous leur runner. */
const TEST_FILE = /(^|\/)tests?\/|\.(test|spec)\.js$/

/** Après migration : aucun conflit et tout `.js` doit relever du mode ESM. */
function scanValidator(root) {
  const { files } = scanModules(root)
  const bad = files.filter((f) => f.conflict || (f.path.endsWith('.js') && f.declared !== 'esm'))
  if (bad.length === 0) return null
  return `fichiers non ESM après migration : ${bad.map((f) => f.conflict ?? f.path).join(', ')}`
}

/** `node --check` : chaque fichier converti doit être un module ESM syntaxiquement valide. */
function syntaxValidator(root, changes) {
  for (const change of changes.filter((c) => c.path.endsWith('.js'))) {
    const result = spawnSync(process.execPath, ['--check', path.join(root, change.path)], {
      encoding: 'utf8'
    })
    if (result.status !== 0) return `${change.path} : ${result.stderr.trim().split('\n')[0]}`
  }
  return null
}

function compileValidator(root) {
  const result = compileCds(root)
  return result.ok ? null : `cds compile db srv en échec : ${result.output.split('\n')[0]}`
}

/** Charge réellement les modules convertis quand les dépendances du projet sont installées. */
function loadValidator(root, changes) {
  if (!fs.existsSync(path.join(root, 'node_modules', '@sap', 'cds'))) return null
  // Les tests (describe/jest) ne se chargent que sous leur runner : seule la syntaxe est vérifiée.
  const urls = changes
    .filter((c) => c.path.endsWith('.js') && !TEST_FILE.test(c.path))
    .map((c) => pathToFileURL(path.join(root, c.path)).href)
  const code = 'for (const url of process.argv.slice(1)) await import(url)'
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code, ...urls], {
    cwd: root,
    encoding: 'utf8',
    timeout: LOAD_TIMEOUT_MS
  })
  return result.status === 0
    ? null
    : `chargement impossible : ${result.stderr.trim().split('\n')[0]}`
}

const defaultValidators = [scanValidator, syntaxValidator, compileValidator, loadValidator]

module.exports = {
  defaultValidators,
  scanValidator,
  syntaxValidator,
  compileValidator,
  loadValidator
}
