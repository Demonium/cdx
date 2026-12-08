const { CliError } = require('../core/errors')
const { assertIdentifier, assertQualified } = require('../core/validate')

const SCALAR_TYPES = [
  'String',
  'LargeString',
  'Integer',
  'Integer64',
  'Decimal',
  'Double',
  'Boolean',
  'Date',
  'DateTime',
  'Timestamp',
  'UUID'
]
const DEFAULT_STRING_LENGTH = 255
const RELATION_TYPES = ['Association', 'Composition']
const ALL_TYPES = [...SCALAR_TYPES, ...RELATION_TYPES]

/** Découpe sur `separator` en ignorant ceux qui sont entre parenthèses. */
function splitTopLevel(text, separator) {
  const parts = []
  let depth = 0
  let current = ''
  for (const char of text) {
    if (char === '(') depth++
    if (char === ')') depth--
    if (char === separator && depth === 0) {
      parts.push(current)
      current = ''
    } else {
      current += char
    }
  }
  parts.push(current)
  return parts.map((part) => part.trim()).filter(Boolean)
}

function toInt(value, label) {
  if (!/^\d+$/.test(String(value))) {
    throw new CliError(`${label} doit être un entier positif : "${value}"`)
  }
  return Number(value)
}

function applyRelationParams(field, params) {
  const [first, second, third] = params
  const hasCardinality = ['one', 'many'].includes(first)
  field.cardinality = hasCardinality ? first : 'one'
  const target = hasCardinality ? second : first
  if (!target) throw new CliError(`${field.type} “${field.name}” exige une entité cible`)
  field.target = assertQualified(target, 'Cible')
  field.backlink = hasCardinality ? third : second
  if (field.backlink) assertIdentifier(field.backlink, 'Backlink')
}

function applyTypeParams(field, params) {
  if (field.type === 'String' && params.length > 0) {
    field.length = toInt(params[0], 'Longueur')
  } else if (field.type === 'Decimal' && params.length > 0) {
    field.precision = toInt(params[0], 'Précision')
    field.scale = toInt(params[1] ?? '0', 'Échelle')
    if (field.scale > field.precision) throw new CliError('Échelle supérieure à la précision')
  } else if (RELATION_TYPES.includes(field.type)) {
    applyRelationParams(field, params)
  } else if (params.length > 0) {
    throw new CliError(`Le type ${field.type} n’accepte pas de paramètres`)
  }
}

const isRelation = (field) => RELATION_TYPES.includes(field.type)
const hasDefault = (field) => field.default !== undefined

/** Chaque règle renvoie un message d'erreur ou false. */
const FIELD_RULES = [
  (field) =>
    isRelation(field) && !field.target && `${field.type} “${field.name}” exige une entité cible`,
  (field) =>
    field.type === 'Composition' &&
    field.cardinality === 'many' &&
    !field.backlink &&
    `Composition many “${field.name}” exige un backlink : Composition(many,Cible,backlink)`,
  (field) =>
    field.type === 'Boolean' &&
    hasDefault(field) &&
    typeof field.default !== 'boolean' &&
    `Valeur par défaut booléenne attendue pour “${field.name}” (true|false)`,
  (field) =>
    ['Integer', 'Integer64'].includes(field.type) &&
    hasDefault(field) &&
    !Number.isInteger(field.default) &&
    `Entier attendu par défaut pour “${field.name}”`
]

function validateField(field) {
  if (field.type === 'String' && field.length === undefined) field.length = DEFAULT_STRING_LENGTH
  const message = FIELD_RULES.map((rule) => rule(field)).find(Boolean)
  if (message) throw new CliError(message)
  return field
}

function parseDefault(raw, type) {
  if (type === 'Boolean') {
    if (!['true', 'false'].includes(raw)) throw new CliError(`Valeur booléenne invalide : "${raw}"`)
    return raw === 'true'
  }
  if (['Integer', 'Integer64', 'Decimal', 'Double'].includes(type)) {
    if (Number.isNaN(Number(raw))) throw new CliError(`Valeur numérique invalide : "${raw}"`)
    return Number(raw)
  }
  return raw
}

function applyModifier(field, modifier) {
  if (modifier === 'required') field.required = true
  else if (modifier === 'key') field.key = true
  else if (modifier.startsWith('default='))
    field.default = parseDefault(modifier.slice(8), field.type)
  else throw new CliError(`Modificateur inconnu : "${modifier}" (required, key, default=…)`)
}

function parseField(segment) {
  const [rawName, rawType, ...modifiers] = splitTopLevel(segment, ':')
  if (!rawName || !rawType) {
    throw new CliError(`Champ invalide : "${segment}" (nom:Type[:modificateurs])`)
  }
  const match = rawType.match(/^(\w+)(?:\((.*)\))?$/)
  if (!match || !ALL_TYPES.includes(match[1])) {
    throw new CliError(`Type CDS non supporté : "${rawType}" (${ALL_TYPES.join(', ')})`)
  }
  const field = { name: assertIdentifier(rawName, 'Nom de champ'), type: match[1] }
  applyTypeParams(field, match[2] ? splitTopLevel(match[2], ',') : [])
  modifiers.forEach((modifier) => applyModifier(field, modifier))
  return validateField(field)
}

/** Parse `--fields "code:String(30):required,price:Decimal(9,2):required,stock:Integer:default=0"`. */
function parseFields(text) {
  const fields = splitTopLevel(String(text ?? ''), ',').map(parseField)
  const names = fields.map((field) => field.name)
  const duplicate = names.find((name, index) => names.indexOf(name) !== index)
  if (duplicate) throw new CliError(`Champ en double : "${duplicate}"`)
  return fields
}

module.exports = {
  parseFields,
  parseField,
  validateField,
  splitTopLevel,
  SCALAR_TYPES,
  RELATION_TYPES,
  ALL_TYPES
}
