const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('../core/errors')

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Fichier de configuration CDS ciblé : `.cdsrc.json` s'il existe, sinon la clé `cds`
 * de package.json. Retourne le document complet et la fonction d'accès à la racine cds.
 */
function readConfig(root) {
  const cdsrc = path.join(root, '.cdsrc.json')
  const isRc = fs.existsSync(cdsrc)
  const file = isRc ? '.cdsrc.json' : 'package.json'
  const absolute = path.join(root, file)
  let doc
  try {
    doc = JSON.parse(fs.readFileSync(absolute, 'utf8'))
  } catch (error) {
    throw new CliError(`${file} illisible ou JSON invalide : ${error.message}`)
  }
  const cdsRoot = () => (isRc ? doc : (doc.cds = isObject(doc.cds) ? doc.cds : {}))
  const peek = () => (isRc ? doc : isObject(doc.cds) ? doc.cds : {})
  return { file, doc, cdsRoot, peek }
}

/** Valeur existante au chemin donné (undefined si absente). */
function getAt(node, keys) {
  return keys.reduce((current, key) => (isObject(current) ? current[key] : undefined), node)
}

// `requires["[p]"].db = "sqlite"` (écrit par cds add) est compatible avec { kind: "sqlite", … }
const isUpgrade = (existing, next) =>
  typeof existing === 'string' && isObject(next) && next.kind === existing

function setAt(node, keys, value) {
  let current = node
  for (const key of keys.slice(0, -1)) {
    if (typeof current[key] === 'string') current[key] = { kind: current[key] }
    if (!isObject(current[key])) current[key] = {}
    current = current[key]
  }
  current[keys[keys.length - 1]] = value
}

/**
 * Classe chaque patch { path, value } : added | unchanged | upgraded | conflict.
 * Aucune écriture : permet l'aperçu et la détection des conflits avant application.
 */
function classifyPatches(cdsRoot, patches) {
  return patches.map((patch) => {
    const existing = getAt(cdsRoot, patch.path)
    let status = 'added'
    if (existing !== undefined) {
      if (same(existing, patch.value)) status = 'unchanged'
      else status = isUpgrade(existing, patch.value) ? 'upgraded' : 'conflict'
    }
    return { ...patch, existing, status }
  })
}

/** Applique les patchs retenus (merge structurel de l'arbre JSON, jamais de remplacement de texte). */
function applyPatches(cdsRoot, classified, { overwrite = false } = {}) {
  for (const patch of classified) {
    if (patch.status === 'unchanged') continue
    if (patch.status === 'conflict' && !overwrite) continue
    setAt(cdsRoot, patch.path, patch.value)
  }
}

const serialize = (doc) => `${JSON.stringify(doc, null, 2)}\n`

module.exports = { readConfig, classifyPatches, applyPatches, serialize, getAt, isObject }
