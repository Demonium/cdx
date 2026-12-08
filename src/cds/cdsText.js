const KNOWN_ASPECTS = ['cuid', 'managed', 'temporal']

function renderDefault(field) {
  if (field.default === undefined) return ''
  const value =
    typeof field.default === 'string' ? `'${field.default.replace(/'/g, "''")}'` : field.default
  return ` default ${value}`
}

function shortTarget(target, namespace) {
  const prefix = `${namespace}.`
  return namespace && target.startsWith(prefix) && !target.slice(prefix.length).includes('.')
    ? target.slice(prefix.length)
    : target
}

function renderType(field, namespace) {
  if (field.type === 'String') return `String(${field.length})`
  if (field.type === 'Decimal' && field.precision !== undefined) {
    return `Decimal(${field.precision},${field.scale ?? 0})`
  }
  if (field.type === 'Association')
    return `Association to ${field.targetRef ?? shortTarget(field.target, namespace)}`
  if (field.type === 'Composition') {
    const target = field.targetRef ?? shortTarget(field.target, namespace)
    if (field.cardinality !== 'many') return `Composition of one ${target}`
    return `Composition of many ${target} on ${field.name}.${field.backlink} = $self`
  }
  return field.type
}

function renderField(field, namespace) {
  const relation = ['Association', 'Composition'].includes(field.type)
  const notNull = field.required && !field.key && !(relation && field.cardinality === 'many')
  const prefix = field.key ? 'key ' : ''
  return `${prefix}${field.name} : ${renderType(field, namespace)}${renderDefault(field)}${notNull ? ' not null' : ''};`
}

/** Génère le texte CDS d'une entité à partir des champs saisis. */
function renderEntity({ name, aspects = [], fields, namespace = '' }) {
  const includes = aspects.length > 0 ? ` : ${aspects.join(', ')}` : ''
  const width = Math.max(...fields.map((f) => f.name.length + (f.key ? 4 : 0)), 0)
  const body = fields.map((field) => {
    const line = renderField(field, namespace)
    const [head, ...rest] = line.split(' : ')
    return `  ${head.padEnd(width)} : ${rest.join(' : ')}`
  })
  return `entity ${name}${includes} {\n${body.join('\n')}\n}`
}

module.exports = { renderEntity, renderField, renderType, KNOWN_ASPECTS }
