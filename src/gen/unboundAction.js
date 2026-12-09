const { CliError } = require('../core/errors')
const { render } = require('../core/templates')
const { maskComments, matchingBrace } = require('../cds/cdsEdit')
const { renderType } = require('../cds/cdsText')
const { SCALAR_TYPES } = require('../cds/fieldSpec')
const { withHandlerServices, insertAtMarker } = require('./actions')

const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
const cdsString = (value) => `'${value.replace(/'/g, "''")}'`

/** Type CDS d'un élément CSN : cds.String + length 30 → String(30). */
function cdsTypeOf(element) {
  const type = element.type.replace(/^cds\./, '')
  if (element.length !== undefined) return `${type}(${element.length})`
  if (element.precision !== undefined) {
    return `${type}(${element.precision}${element.scale === undefined ? '' : `, ${element.scale}`})`
  }
  return type
}

/** Clés (hors associations) d'une entité. */
const keysOf = (definition) =>
  Object.entries(definition.elements ?? {}).filter(
    ([, element]) => element.key && element.type !== 'cds.Association'
  )

/** Clé unique d'une entité de service : devient le paramètre obligatoire. */
function singleKey(entityName, definition) {
  const keys = keysOf(definition)
  if (keys.length !== 1) {
    throw new CliError(
      `${entityName} a ${keys.length} clés : une action sur une ligne exige une clé unique ; ` +
        'pour rechercher par colonnes, ajoute --search.'
    )
  }
  const [name, element] = keys[0]
  return { name, type: cdsTypeOf(element) }
}

/** Colonnes renseignées par CAP lui-même (managed, calculées) : jamais saisies par l'agent. */
const COMPUTED_ANNOTATIONS = ['@cds.on.insert', '@cds.on.update', '@Core.Computed']

const baseType = (element) => element.type?.replace(/^cds\./, '')

const isEligibleColumn = (element, withKeys) =>
  (withKeys || !element.key) &&
  !element.virtual &&
  !element.target &&
  element.type?.startsWith('cds.') &&
  SCALAR_TYPES.includes(baseType(element)) &&
  !COMPUTED_ANNOTATIONS.some((annotation) => element[annotation] !== undefined)

/**
 * Colonnes de l'entité utilisables comme paramètres d'entrée (types et contraintes du schéma) :
 * ni la clé (déjà premier paramètre), ni associations, ni colonnes gérées par CAP.
 */
function eligibleColumns(definition, { withKeys = false } = {}) {
  return Object.entries(definition.elements ?? {})
    .filter(([, element]) => isEligibleColumn(element, withKeys))
    .map(([name, element]) => ({
      name,
      type: baseType(element),
      length: element.length,
      precision: element.precision,
      scale: element.scale,
      // critère de recherche : toujours facultatif
      notNull: !withKeys && element.notNull === true,
      cds: cdsTypeOf(element)
    }))
}

/** Résout `--fields a,b` en colonnes, avec un message qui liste les colonnes disponibles. */
function pickColumns(entityName, definition, names, options = {}) {
  const columns = eligibleColumns(definition, options)
  return names.map((name) => {
    if (!options.withKeys && definition.elements?.[name]?.key) {
      throw new CliError(
        `${name} est la clé de ${entityName} : elle est déjà le premier paramètre.`
      )
    }
    const column = columns.find((c) => c.name === name)
    if (!column) {
      const available = columns.map((c) => c.name).join(', ')
      throw new CliError(
        `Colonne "${name}" inutilisable comme paramètre de ${entityName}. Colonnes disponibles : ${available}.`
      )
    }
    return column
  })
}

/** `name : String(100) not null` — type de la colonne, sinon type déclaré via --params. */
const paramDeclaration = (param) =>
  `${param.name} : ${param.cds ?? renderType(param, '')}${param.notNull ? ' not null' : ''}`

/** Déclaration CDS de l'action non liée (description = description de l'outil MCP). */
function declaration({ action, description, key, params: inputs = [], returns }) {
  const first = key ? [`${key.name} : ${key.type} not null`] : []
  const params = [...first, ...inputs.map(paramDeclaration)].join(', ')
  const lines = description ? [`  @description: ${cdsString(description)}`] : []
  lines.push(`  action ${action}(${params})${returns ? ` returns ${returns}` : ''};`)
  return lines.join('\n')
}

/** Insère la déclaration à la fin du bloc `service <shortName> { … }` (rien d'autre ne bouge). */
function addToService(text, shortName, block) {
  const masked = maskComments(text)
  const pattern = new RegExp(String.raw`\bservice\s+${escapeRe(shortName)}\b[^{;]*\{`)
  const service = masked.match(pattern)
  if (!service) throw new CliError(`Déclaration "service ${shortName} { … }" introuvable.`)
  const close = matchingBrace(text, service.index + service[0].length - 1)
  if (close === -1) throw new CliError(`Service ${shortName} : accolades non appariées.`)
  return `${text.slice(0, close).trimEnd()}\n\n${block}\n${text.slice(close)}`
}

const hasUnboundHandler = (content, action) =>
  new RegExp(String.raw`this\.on\(\s*'${escapeRe(action)}'\s*,\s*async\b`).test(content)

/** Handler non lié : la clé arrive dans request.data (et non request.params). */
function addHandlerUnboundAction(
  content,
  meta,
  info,
  adapterImport,
  template = 'handler-unbound-action'
) {
  const next = withHandlerServices(content, meta, adapterImport)
  if (hasUnboundHandler(next, info.action)) return next
  return insertAtMarker(next, 'handlers', render(template, info)).content
}

module.exports = {
  keysOf,
  singleKey,
  eligibleColumns,
  pickColumns,
  declaration,
  addToService,
  addHandlerUnboundAction,
  cdsTypeOf
}
