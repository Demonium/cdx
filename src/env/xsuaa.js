const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('../core/errors')
const { isObject } = require('./config')

const XS_FILE = 'xs-security.json'
const UNION_KEYS = ['scopes', 'role-templates', 'attributes']

function readXs(root) {
  const file = path.join(root, XS_FILE)
  if (!fs.existsSync(file)) return null
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new CliError(`${XS_FILE} n’est pas un JSON valide : ${error.message}`)
  }
}

/** Écriture atomique : fichier temporaire dans le même dossier puis renommage. */
function writeAtomic(file, content) {
  const temporary = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temporary, content, 'utf8')
  fs.renameSync(temporary, file)
}

const save = (root, doc) =>
  writeAtomic(path.join(root, XS_FILE), `${JSON.stringify(doc, null, 2)}\n`)

/** Fixe `tenant-mode` (dedicated | shared) dans xs-security.json s'il existe. */
function setTenantMode(root, mode) {
  const doc = readXs(root)
  if (!doc || doc['tenant-mode'] === mode) return false
  save(root, { ...doc, 'tenant-mode': mode })
  return true
}

function unionByName(existing = [], generated = []) {
  const names = new Set(existing.map((item) => item?.name))
  return [...existing, ...generated.filter((item) => !names.has(item?.name))]
}

/**
 * Régénère les scopes / role-templates depuis le modèle (`cds compile srv --to xsuaa`) et les
 * fusionne dans xs-security.json (l'existant est conservé). La sortie est capturée par le
 * processus : aucune redirection shell.
 */
function regenerateXsuaa(root, run) {
  const result = run(['compile', 'srv', '--to', 'xsuaa'])
  if (!result.ok) throw new CliError(`cds compile --to xsuaa a échoué : ${result.stderr.trim()}`)
  let generated
  try {
    generated = JSON.parse(result.stdout)
  } catch {
    throw new CliError('Sortie XSUAA illisible (JSON attendu).')
  }
  if (!isObject(generated)) throw new CliError('Descripteur XSUAA généré invalide.')
  const existing = readXs(root) ?? {}
  const merged = { ...generated, ...existing }
  UNION_KEYS.forEach((key) => {
    merged[key] = unionByName(existing[key], generated[key])
  })
  const next = `${JSON.stringify(merged, null, 2)}\n`
  const file = path.join(root, XS_FILE)
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
  if (current === next) return false
  writeAtomic(file, next)
  return true
}

module.exports = { setTenantMode, regenerateXsuaa, writeAtomic }
