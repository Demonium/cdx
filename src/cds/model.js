const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('../core/errors')
const { listCdsFiles } = require('./discover')
const { resolveInProject } = require('../core/paths')

const MODEL_EXTENSIONS = ['', '.cds', '.csn', '.json']

function loadCds(root) {
  try {
    return require(require.resolve('@sap/cds', { paths: [root] }))
  } catch {
    return require('@sap/cds')
  }
}

/**
 * Services OData déjà importés (cds.requires.<id>.model, ex. ZSALES_SRV → srv/external/ZSALES_SRV).
 * Les entrées sans `model` (db, auth, …) sont ignorées.
 */
function importedServices(root) {
  let requires
  try {
    requires = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).cds?.requires
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw new CliError(`package.json illisible : ${error.message}`)
  }
  return Object.entries(requires ?? {})
    .filter(([, entry]) => typeof entry?.model === 'string')
    .map(([id, entry]) => ({ id, model: entry.model }))
}

/**
 * Modèles importés présents dans le projet : ils ne sont référencés par aucun `using` quand
 * aucun service CAP ne les expose.
 */
function importedModels(root) {
  return importedServices(root)
    .map(({ model }) => resolveInProject(root, model))
    .filter((file) => MODEL_EXTENSIONS.some((ext) => fs.existsSync(`${file}${ext}`)))
}

/**
 * Charge et valide le modèle CDS complet du projet (CSN, en processus). `imported` ajoute les
 * modèles des services distants (sync et watch des entités déclarées depuis un service OData).
 */
async function loadModel(root, { imported = false } = {}) {
  const cds = loadCds(root)
  const previous = cds.root
  cds.root = path.resolve(root)
  try {
    const files = [...listCdsFiles(root), ...(imported ? importedModels(root) : [])]
    return await cds.load(files.length > 0 ? files : '*')
  } catch (error) {
    const detail = error.messages ? error.messages.join('\n') : error.message
    throw new CliError(`Modèle CDS invalide :\n${detail}`)
  } finally {
    cds.root = previous
  }
}

function isDatabaseEntity(definition) {
  return definition.kind === 'entity' && !definition.query && !definition.projection
}

function sourceFile(definition) {
  const file = definition.$location && definition.$location.file
  return file ? file.split('\\').join('/') : undefined
}

/** Liste les entités persistées (hors projections) avec fichier source et namespace. */
function listEntities(csn) {
  return Object.entries(csn.definitions ?? {})
    .filter(([name, def]) => !name.startsWith('cds.') && isDatabaseEntity(def))
    .map(([fqn, def]) => {
      const dot = fqn.lastIndexOf('.')
      return {
        fqn,
        namespace: dot === -1 ? '' : fqn.slice(0, dot),
        name: fqn.slice(dot + 1),
        file: sourceFile(def)
      }
    })
}

function findEntity(csn, fqn) {
  const definition = csn.definitions?.[fqn]
  if (!definition) throw new CliError(`Entité introuvable dans le modèle CDS : ${fqn}`)
  if (!isDatabaseEntity(definition)) {
    throw new CliError(`${fqn} n’est pas une entité de base de données (projection ou autre).`)
  }
  return definition
}

module.exports = {
  loadModel,
  listEntities,
  findEntity,
  importedServices,
  sourceFile,
  isDatabaseEntity,
  loadCds
}
