const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('../core/errors')

const LANGUAGES = ['js', 'ts']
const MANIFEST_FILE = '.cdx/manifest.json'

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** Projet préparé pour TypeScript : la dépendance `typescript` (dependencies ou devDependencies). */
function hasTypeScriptTooling(root) {
  const pkg = readJson(path.join(root, 'package.json')) ?? {}
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  return 'typescript' in deps
}

/**
 * Langage du code généré, par ordre de priorité :
 * 1. `--lang js|ts` explicite ;
 * 2. projet déjà généré : le langage enregistré au manifeste (sans lui : `js`), car un projet ne
 *    mélange pas .js et .ts ;
 * 3. projet encore vide : `ts` si `typescript` est une dépendance (même si `cdx init` a enregistré
 *    `js` avant l'ajout de TypeScript), sinon le langage enregistré, sinon `js`.
 */
function resolveLanguage(root, requested) {
  const manifest = readJson(path.join(root, MANIFEST_FILE))
  const generated = Object.keys(manifest?.entities ?? {}).length > 0
  const current = generated ? (manifest?.language ?? 'js') : undefined
  if (requested !== undefined) {
    if (!LANGUAGES.includes(requested)) {
      throw new CliError(`--lang invalide : "${requested}" (${LANGUAGES.join('|')}).`)
    }
    if (current && current !== requested) {
      throw new CliError(
        `Ce projet est généré en ${current} : passer en ${requested} mélangerait des .js et des .ts. ` +
          'Supprime le code généré puis relance, ou utilise "migrate --to typescript".'
      )
    }
    return requested
  }
  if (current) return current
  return hasTypeScriptTooling(root) ? 'ts' : (manifest?.language ?? 'js')
}

/** Extension des fichiers source générés. */
const extensionOf = (lang) => (lang === 'ts' ? 'ts' : 'js')

module.exports = { resolveLanguage, extensionOf, hasTypeScriptTooling, LANGUAGES }
