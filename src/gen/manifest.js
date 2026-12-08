const { readIfExists } = require('../core/writer')
const { resolveInProject } = require('../core/paths')
const pkg = require('../../package.json')
const { LAYERED } = require('./layout')

const MANIFEST_PATH = '.cdx/manifest.json'

/** Un nouveau projet adopte un dossier par type de classe (`src/domain`, `src/services`…). */
function emptyManifest() {
  return { version: 1, generatorVersion: pkg.version, layout: LAYERED, entities: {} }
}

async function readManifest(root) {
  const text = await readIfExists(resolveInProject(root, MANIFEST_PATH))
  return text ? JSON.parse(text) : emptyManifest()
}

function sortKeys(object) {
  return Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)))
}

function serializeManifest(manifest) {
  const sorted = { ...manifest, entities: sortKeys(manifest.entities) }
  if (manifest.environments) sorted.environments = sortKeys(manifest.environments)
  if (manifest.schemas) sorted.schemas = sortKeys(manifest.schemas)
  return JSON.stringify(sorted, null, 2)
}

const SCHEMA_STATUSES = ['generated', 'managed', 'custom']

/**
 * Enregistre un schéma CDS : `managed` (créé par cdx, complété de façon additive) ou
 * `custom` (fichier préexistant, jamais réécrit) ; `generated` est réservé au remplaçable.
 */
function recordSchema(manifest, file, { namespace, status, index }) {
  if (!SCHEMA_STATUSES.includes(status)) throw new Error(`Statut de schéma inconnu : ${status}`)
  manifest.schemas = {
    ...(manifest.schemas ?? {}),
    [file]: { namespace: namespace ?? null, status, index: index ?? null }
  }
  return manifest
}

/** Enregistre la correspondance exacte profil CAP → .mtaext (et ce qui permet de le resynchroniser). */
function recordEnvironment(manifest, profile, info) {
  manifest.environments = { ...(manifest.environments ?? {}), [profile]: info }
  return manifest
}

/** Retire un environnement du manifeste (utilisé par `remove environment`). */
function forgetEnvironment(manifest, profile) {
  const { [profile]: _removed, ...rest } = manifest.environments ?? {}
  manifest.environments = rest
  return manifest
}

function saveManifest(writer, manifest) {
  return writer.write(MANIFEST_PATH, serializeManifest(manifest), { mode: 'generated' })
}

/** Enregistre (sans doublon) une entité et ses fichiers générés / personnalisés. */
function recordEntity(manifest, meta, { generatedFiles, customFiles, components }) {
  const previous = manifest.entities[meta.fqn] ?? {}
  const union = (a = [], b = []) => [...new Set([...a, ...b])].sort()
  manifest.generatorVersion = pkg.version
  manifest.entities[meta.fqn] = {
    source: meta.source,
    className: meta.className,
    modelHash: meta.hash,
    components: union(previous.components, components),
    generatedFiles: union(previous.generatedFiles, generatedFiles),
    customFiles: union(previous.customFiles, customFiles),
    ...(meta.remote ? { remote: meta.remote } : {})
  }
  return manifest
}

module.exports = {
  MANIFEST_PATH,
  readManifest,
  saveManifest,
  recordEntity,
  recordEnvironment,
  forgetEnvironment,
  recordSchema,
  SCHEMA_STATUSES,
  emptyManifest,
  serializeManifest
}
