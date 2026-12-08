const crypto = require('node:crypto')
const { findEntity, sourceFile } = require('./model')

const MAX_TYPE_DEPTH = 10

/** Résout les types nommés (`type Money : Decimal(9,2)`) jusqu'à un type builtin. */
function resolveType(csn, element) {
  let current = { ...element }
  for (
    let depth = 0;
    depth < MAX_TYPE_DEPTH && current.type && !current.type.startsWith('cds.');
    depth++
  ) {
    const base = csn.definitions?.[current.type]
    if (!base) break
    const { kind: _kind, ...rest } = base
    current = { ...rest, ...current, type: base.type }
  }
  return current
}

function aspectOrigins(csn, includes = [], seen = new Set()) {
  const origins = new Map()
  for (const include of includes) {
    if (seen.has(include)) continue
    seen.add(include)
    const aspect = csn.definitions?.[include]
    if (!aspect) continue
    const nested = aspectOrigins(csn, aspect.includes, seen)
    nested.forEach((origin, name) => origins.set(name, origin))
    Object.keys(aspect.elements ?? {}).forEach((name) => origins.set(name, include))
  }
  return origins
}

function literalDefault(element) {
  const value = element.default && element.default.val
  return value === undefined ? null : value
}

function relationKind(element) {
  if (element.type === 'cds.Composition') return 'composition'
  return element.type === 'cds.Association' ? 'association' : 'scalar'
}

function baseField(csn, name, element, origins) {
  const resolved = resolveType(csn, element)
  const kind = relationKind(resolved)
  const key = Boolean(resolved.key)
  return {
    name,
    kind,
    cdsType: resolved.type,
    length: resolved.length ?? null,
    precision: resolved.precision ?? null,
    scale: resolved.scale ?? null,
    key,
    required: key || Boolean(resolved.notNull),
    default: literalDefault(resolved),
    virtual: Boolean(resolved.virtual),
    origin: origins.get(name) ?? null,
    target: resolved.target ?? null,
    many: resolved.cardinality?.max === '*'
  }
}

function targetKeys(csn, element) {
  const target = csn.definitions?.[element.target]
  if (!target) return []
  return Object.entries(target.elements ?? {})
    .filter(([, el]) => el.key)
    .map(([name, el]) => ({ name, field: resolveType(csn, el) }))
}

/**
 * Clés de l'association : `keys` explicites (une navigation OData importée a `keys: []`, donc
 * aucune), sinon les clés de la cible (association managée).
 */
function associationKeys(csn, element) {
  if (!Array.isArray(element.keys)) return targetKeys(csn, element)
  const target = csn.definitions?.[element.target]
  return element.keys
    .filter((key) => Array.isArray(key.ref) && key.ref.length === 1)
    .filter((key) => target?.elements?.[key.ref[0]])
    .map((key) => ({
      name: key.as ?? key.ref[0],
      field: resolveType(csn, target.elements[key.ref[0]])
    }))
}

/** Clés étrangères implicites d'une association "to one" managée (`product_ID`), jamais avec `on`. */
function foreignKeys(csn, field, element) {
  if (field.kind !== 'association' || field.many || element.on) return []
  return associationKeys(csn, element).map(({ name, field: keyElement }) => ({
    ...baseField(csn, `${field.name}_${name}`, keyElement, new Map()),
    key: false,
    required: field.required,
    default: null,
    fkOf: field.name
  }))
}

/**
 * Définition normalisée d'une entité : indépendante des positions ($location),
 * de l'ordre des clés d'objet et des annotations — base du hash stable.
 */
function normalizeEntity(csn, fqn) {
  const definition = findEntity(csn, fqn)
  const origins = aspectOrigins(csn, definition.includes)
  const fields = []
  for (const [name, element] of Object.entries(definition.elements ?? {})) {
    const field = baseField(csn, name, element, origins)
    fields.push(field, ...foreignKeys(csn, field, resolveType(csn, element)))
  }
  const dot = fqn.lastIndexOf('.')
  return {
    fqn,
    namespace: dot === -1 ? '' : fqn.slice(0, dot),
    entityName: fqn.slice(dot + 1),
    source: sourceFile(definition),
    includes: [...(definition.includes ?? [])],
    keys: fields.filter((f) => f.key).map((f) => f.name),
    fields
  }
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

/** Hash SHA-256 de la définition normalisée (hors source/emplacement et ordre de déclaration). */
function hashEntity(normalized) {
  const payload = {
    fqn: normalized.fqn,
    includes: [...normalized.includes].sort(),
    fields: [...normalized.fields].sort((a, b) => a.name.localeCompare(b.name))
  }
  return crypto.createHash('sha256').update(stableStringify(payload)).digest('hex')
}

module.exports = { normalizeEntity, hashEntity, stableStringify, resolveType }
