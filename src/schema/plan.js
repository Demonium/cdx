const path = require('node:path')
const { analyzeSchema, mergeUsing, setNamespace } = require('../cds/cdsEdit')
const { indexImportPath, indexReferences } = require('../gen/srvCds')

const COMMON = '@sap/cds/common'
const COMMON_ASPECTS = ['cuid', 'managed']
const DEFAULT_SCHEMA = 'schema'
const DEFAULT_INDEX = 'db/index.cds'
const NAME = /^[A-Za-z][\w-]{0,60}$/
const NAMESPACE = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*$/
const DB_FILE = /^db\/([\w-]+\/){0,3}[\w-]+\.cds$/
const NO_INDEX = { file: null, chain: false, kind: 'unchanged' }

/**
 * @typedef {object} AddSchemaOptions
 * @property {string} cwd Racine du projet CAP.
 * @property {string} [name] Nom logique du schéma (→ db/<nom>.cds).
 * @property {string} [file] Fichier cible sous db/ (prioritaire sur `name`).
 * @property {string} [namespace] Namespace CDS du schéma.
 * @property {boolean} [withCommonAspects] Importe cuid et managed depuis @sap/cds/common.
 * @property {string} [index] Fichier d'index à mettre à jour (défaut db/index.cds).
 * @property {boolean} [updateIndex] false pour ne jamais toucher à l'index.
 * @property {boolean} [force] Autorise l'insertion d'un namespace dans un fichier existant.
 * @property {boolean} [dryRun] Ne rien écrire.
 *
 * @typedef {{ level: 'info'|'warning'|'error', code: string, message: string }} Diagnostic
 * @typedef {{ path: string, kind: 'create'|'update'|'unchanged', content?: string }} FileOperation
 * @typedef {{ file: string|null, chain: boolean, kind: 'create'|'update'|'unchanged' }} IndexPlan
 * @typedef {object} SchemaPlan
 * @property {string} projectRoot
 * @property {string} schemaFile
 * @property {string} [namespace]
 * @property {string|null} indexFile
 * @property {IndexPlan} index
 * @property {FileOperation[]} operations
 * @property {Diagnostic[]} diagnostics
 *
 * @typedef {{ read: (file: string) => string|null }} ProjectSnapshot
 */

/** Nom de fichier : kebab-case sans singularisation (`orders` reste `orders`). */
const kebab = (name) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[_\s]+/g, '-')
    .toLowerCase()

const diagnostic = (level, code, message) => ({ level, code, message })
const failure = (code, message) => ({ error: diagnostic('error', code, message) })

function resolveSchemaFile({ name, file }) {
  if (file !== undefined) {
    const cleaned = String(file).replace(/^\.\//, '')
    if (DB_FILE.test(cleaned)) return { file: cleaned }
    return failure('INVALID_FILE', `Fichier invalide : "${file}" (db/…/<nom>.cds).`)
  }
  if (name !== undefined && !NAME.test(name)) {
    return failure('INVALID_NAME', `Nom de schéma invalide : "${name}".`)
  }
  return { file: `db/${kebab(name ?? DEFAULT_SCHEMA)}.cds` }
}

/** Squelette d'un nouveau schéma : en-tête, namespace et imports demandés, aucune entité. */
function skeleton({ file, namespace, withCommonAspects }) {
  let text = `// Schéma ${file}\n`
  if (namespace) text += `namespace ${namespace};\n`
  if (withCommonAspects) text = mergeUsing(text, COMMON_ASPECTS, COMMON)
  return text.endsWith('\n') ? text : `${text}\n`
}

/** Complète un fichier existant de façon strictement additive (jamais d'écrasement). */
function extendExisting(existing, file, options) {
  const analysis = analyzeSchema(existing)
  const [declared] = analysis.namespaces
  const { namespace, withCommonAspects, force } = options
  if (analysis.ambiguous) {
    return failure(
      'AMBIGUOUS_FILE',
      `${file} contient plusieurs namespaces ou contextes : cible ambiguë.`
    )
  }
  if (namespace && declared && namespace !== declared) {
    return failure(
      'NAMESPACE_CONFLICT',
      `${file} déclare le namespace ${declared}, pas ${namespace}.`
    )
  }
  let next = existing
  if (namespace && !declared) {
    if (analysis.entities.length > 0 && !force) {
      return failure(
        'WOULD_RENAME_ENTITIES',
        `${file} contient déjà des entités sans namespace : l'ajouter changerait leurs noms (--force pour l'accepter).`
      )
    }
    next = setNamespace(next, namespace)
  }
  if (withCommonAspects) next = mergeUsing(next, COMMON_ASPECTS, COMMON)
  return { content: next, namespace: declared ?? namespace }
}

function planSchemaFile(options, file, snapshot) {
  const existing = snapshot.read(file)
  if (existing === null) {
    const content = skeleton({ file, ...options })
    return { operation: { path: file, kind: 'create', content }, namespace: options.namespace }
  }
  const result = extendExisting(existing, file, options)
  if (result.error) return result
  const kind = result.content === existing ? 'unchanged' : 'update'
  return { operation: { path: file, kind, content: result.content }, namespace: result.namespace }
}

/** Index à mettre à jour : db/index.cds s'il existe, ou si le schéma est dans un sous-dossier. */
function planIndex(options, schemaFile, snapshot) {
  if (options.updateIndex === false) return NO_INDEX
  const explicit = options.index !== undefined
  const indexFile = options.index ?? DEFAULT_INDEX
  if (!DB_FILE.test(indexFile) || indexFile === schemaFile) return NO_INDEX
  const nested = schemaFile.split('/').length > 2
  const existing = snapshot.read(indexFile)
  if (!explicit && existing === null && !nested) return NO_INDEX
  // db/index.cds passe toujours par la chaîne : un index créé est amorcé avec les .cds déjà présents
  const chain = indexFile === DEFAULT_INDEX
  const hop = chain && nested ? `${path.posix.dirname(schemaFile)}/index.cds` : indexFile
  const hopText = hop === indexFile ? existing : snapshot.read(hop)
  const upToDate = indexReferences(hopText, indexImportPath(hop, schemaFile))
  const kind = hopText === null ? 'create' : upToDate ? 'unchanged' : 'update'
  return { file: indexFile, chain, kind }
}

function validateInputs(options) {
  const errors = []
  if (options.namespace && !NAMESPACE.test(options.namespace)) {
    errors.push(
      diagnostic('error', 'INVALID_NAMESPACE', `Namespace invalide : "${options.namespace}".`)
    )
  }
  if (options.index !== undefined && !DB_FILE.test(options.index)) {
    errors.push(
      diagnostic('error', 'INVALID_INDEX', `Index invalide : "${options.index}" (db/…/<nom>.cds).`)
    )
  }
  return errors
}

/**
 * Calcule le plan de création / complétion d'un schéma CDS, sans aucun effet de bord.
 * @param {AddSchemaOptions} options
 * @param {ProjectSnapshot} snapshot
 * @returns {SchemaPlan}
 */
function planSchema(options, snapshot) {
  const diagnostics = validateInputs(options)
  const resolved = resolveSchemaFile(options)
  if (resolved.error) diagnostics.push(resolved.error)
  const base = { projectRoot: options.cwd, schemaFile: resolved.file ?? '', operations: [] }
  if (diagnostics.length > 0) return { ...base, indexFile: null, index: NO_INDEX, diagnostics }
  const schema = planSchemaFile(options, resolved.file, snapshot)
  if (schema.error) diagnostics.push(schema.error)
  const index = schema.error ? NO_INDEX : planIndex(options, resolved.file, snapshot)
  if (!schema.error && !schema.namespace) {
    const message = 'Aucun namespace : les entités auront un nom non qualifié.'
    diagnostics.push(diagnostic('warning', 'NO_NAMESPACE', message))
  }
  const operations = schema.operation ? [schema.operation] : []
  if (index.file) operations.push({ path: index.file, kind: index.kind })
  return {
    ...base,
    namespace: schema.namespace,
    indexFile: index.file,
    index,
    operations,
    diagnostics
  }
}

module.exports = { planSchema, DEFAULT_INDEX, COMMON_ASPECTS }
