const { normalize } = require('../core/names')
const { hashEntity } = require('../cds/normalize')
const { coerceExpression, literal, mapType } = require('../cds/typemap')
const pkg = require('../../package.json')

const GENERATOR = 'cdx'

function isPersisted(field) {
  return field.kind === 'scalar' && !field.virtual
}

/** Type TypeScript d'un champ : table `typemap` pour les scalaires, `unknown` pour les relations. */
function tsTypeOf(field) {
  if (field.kind !== 'scalar') return field.many ? 'unknown[]' : 'unknown'
  const base = mapType(field.cdsType).js.split('|').join(' | ')
  return base === 'unknown' ? base : `${base} | null`
}

/**
 * En TypeScript, `data.x` est `unknown` : Int64 et Decimal, recopiés tels quels ou passés à
 * BigInt, doivent d'abord être typés. Number() accepte `unknown`.
 */
function typedAccess(field, strategy, access, lang) {
  const { js, kind } = mapType(field.cdsType)
  const numeric = kind === 'int64' || kind === 'decimal'
  if (lang !== 'ts' || !numeric || strategy === 'number') return access
  return `${access} as ${js.split('|').join(' | ')}`
}

/** Expression d'initialisation d'un champ dans le constructeur généré. */
function initExpression(field, strategy, lang = 'js') {
  const access = `data.${field.name}`
  if (field.kind !== 'scalar' && field.many) return `Array.isArray(${access}) ? ${access} : []`
  if (field.kind !== 'scalar') return access
  const fallback = literal(field.default)
  const binary = mapType(field.cdsType).kind === 'binary' && lang === 'ts'
  // En TypeScript, `data.x` est `unknown` : Buffer.from exige une valeur typée.
  const coerced = binary
    ? `Buffer.isBuffer(${access}) ? ${access} : Buffer.from(String(${access}))`
    : coerceExpression(field.cdsType, typedAccess(field, strategy, access, lang), strategy)
  return `${access} == null ? ${fallback} : ${coerced}`
}

function describeType(field) {
  if (field.kind !== 'scalar') {
    const verb = field.kind === 'composition' ? 'Composition' : 'Association'
    return `${verb} ${field.many ? 'to many' : 'to one'} ${field.target}`
  }
  const base = field.cdsType.replace(/^cds\./, '')
  if (field.length) return `${base}(${field.length})`
  if (field.precision) return `${base}(${field.precision},${field.scale ?? 0})`
  return base
}

/** Préfixe des navigations SAP : `to_Booking`, `toItems` (pas `total` ni `tokens`). */
const NAV_PREFIX = /^(?:to_|to(?=[A-Z]))/
/** Noms qui heurteraient les méthodes du repository (findById, findAll, findByIdWith, findBy). */
const RESERVED_NAVS = new Set(['ById', 'All', 'ByIdWith', 'By'])

const pascalWords = (text) =>
  text
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('')

/**
 * Associations et compositions de l'entité, pour les méthodes de navigation :
 * `to_Booking` → `nav: 'Booking'` (repository `findBooking`, service `getTravelBooking`).
 */
function associationsOf(fields) {
  const used = new Set()
  return fields
    .filter((field) => field.kind !== 'scalar' && field.target)
    .map((field) => {
      let nav = pascalWords(field.name.replace(NAV_PREFIX, ''))
      if (!nav || used.has(nav) || RESERVED_NAVS.has(nav)) nav = pascalWords(field.name)
      used.add(nav)
      const targetEntity = field.target.slice(field.target.lastIndexOf('.') + 1)
      return {
        name: field.name,
        nav,
        target: field.target,
        targetEntity,
        targetClass: normalize(targetEntity).pascal,
        many: field.many,
        describe: describeType(field)
      }
    })
}

/** Contenu du fichier metadata (déterministe : aucune date, aucun chemin absolu). */
function metadataOf(normalized, className, hash) {
  const fields = {}
  for (const field of normalized.fields) {
    const { name, ...rest } = field
    fields[name] = rest
  }
  return {
    generator: GENERATOR,
    generatorVersion: pkg.version,
    entity: normalized.fqn,
    source: normalized.source,
    className,
    entityName: normalized.entityName,
    includes: normalized.includes,
    keys: normalized.keys,
    fields,
    modelHash: hash
  }
}

/** Modèle de vue passé aux templates Handlebars. */
function buildMeta(normalized, { numericStrategy = 'preserve', lang = 'js' } = {}) {
  const names = normalize(normalized.entityName)
  const hash = hashEntity(normalized)
  const has = (name) => normalized.fields.some((f) => f.name === name)
  return {
    fqn: normalized.fqn,
    namespace: normalized.namespace,
    entityName: normalized.entityName,
    source: normalized.source,
    className: names.pascal,
    classCamel: names.camel,
    classKebab: names.kebab,
    classPlural: names.plural,
    pluralCamel: names.pluralCamel,
    keyName: normalized.keys[0] ?? 'ID',
    keys: normalized.keys,
    lang,
    // module cds-typer de l'entité (`#cds-models/<ns>`), vide sans namespace
    modelModule: normalized.namespace
      ? `#cds-models/${normalized.namespace.split('.').join('/')}`
      : '',
    classFields: normalized.fields.map((field) => ({
      name: field.name,
      expression: initExpression(field, numericStrategy, lang),
      tsType: tsTypeOf(field)
    })),
    persistFields: normalized.fields
      .filter((field) => isPersisted(field) && field.origin !== 'managed')
      .map((field) => field.name),
    dataColumns: normalized.fields
      .filter((field) => field.kind === 'scalar' && !field.virtual && field.origin !== 'managed')
      .map((field) => field.name),
    hasStock: has('stock'),
    hasActive: has('active'),
    associations: associationsOf(normalized.fields),
    hash,
    metadata: metadataOf(normalized, names.pascal, hash),
    fields: normalized.fields
  }
}

module.exports = { buildMeta, describeType, GENERATOR, metadataOf }
