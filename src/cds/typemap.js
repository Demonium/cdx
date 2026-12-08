/**
 * Table centrale CDS → JavaScript.
 * `kind` pilote la stratégie de coercition (cf. coerceExpression).
 */
const TYPE_MAP = {
  'cds.String': { js: 'string', kind: 'string' },
  'cds.LargeString': { js: 'string', kind: 'string' },
  'cds.UUID': { js: 'string', kind: 'string' },
  'cds.Boolean': { js: 'boolean', kind: 'boolean' },
  'cds.Integer': { js: 'number', kind: 'number' },
  'cds.Int16': { js: 'number', kind: 'number' },
  'cds.Int32': { js: 'number', kind: 'number' },
  'cds.UInt8': { js: 'number', kind: 'number' },
  'cds.Integer64': { js: 'number|string|bigint', kind: 'int64' },
  'cds.Int64': { js: 'number|string|bigint', kind: 'int64' },
  'cds.Decimal': { js: 'number|string', kind: 'decimal' },
  'cds.DecimalFloat': { js: 'number|string', kind: 'decimal' },
  'cds.Double': { js: 'number', kind: 'number' },
  'cds.Date': { js: 'string', kind: 'date' },
  'cds.Time': { js: 'string', kind: 'string' },
  'cds.DateTime': { js: 'string', kind: 'datetime' },
  'cds.Timestamp': { js: 'string', kind: 'datetime' },
  'cds.Binary': { js: 'Buffer', kind: 'binary' },
  'cds.LargeBinary': { js: 'Buffer', kind: 'binary' }
}

const FALLBACK = { js: 'unknown', kind: 'raw' }

function mapType(cdsType) {
  return TYPE_MAP[cdsType] ?? FALLBACK
}

const COERCIONS = {
  string: (v) => `String(${v})`,
  boolean: (v) => `Boolean(${v})`,
  number: (v) => `Number(${v})`,
  date: (v) => `${v} instanceof Date ? ${v}.toISOString().slice(0, 10) : String(${v})`,
  datetime: (v) => `${v} instanceof Date ? ${v}.toISOString() : String(${v})`,
  binary: (v) => `Buffer.isBuffer(${v}) ? ${v} : Buffer.from(${v})`,
  raw: (v) => v
}

/**
 * Expression JS qui convertit `valueExpr` selon le type CDS et la stratégie numérique.
 * - preserve : Int64/Decimal conservés tels que fournis par CAP (pas de perte de précision)
 * - number   : conversion en Number
 * - bigint   : Int64 → BigInt ; Decimal conservé (un BigInt ne représente pas les décimales)
 */
function coerceExpression(cdsType, valueExpr, strategy = 'preserve') {
  const { kind } = mapType(cdsType)
  if (kind === 'int64' || kind === 'decimal') {
    if (strategy === 'number') return COERCIONS.number(valueExpr)
    if (strategy === 'bigint' && kind === 'int64') return `BigInt(${valueExpr})`
    return valueExpr
  }
  return COERCIONS[kind](valueExpr)
}

function literal(value) {
  if (value === undefined || value === null) return 'undefined'
  if (typeof value !== 'string') return String(value)
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

module.exports = { TYPE_MAP, mapType, coerceExpression, literal }
