const { CliError } = require('./errors')

const NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const QUALIFIED_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/
const NUMERIC_STRATEGIES = ['preserve', 'number', 'bigint']

function assertName(value, label = 'nom') {
  if (typeof value !== 'string' || !NAME_RE.test(value)) {
    throw new CliError(
      `${label} invalide : "${value}" (lettres, chiffres, "-" et "_" uniquement, sans "/" ni "..")`
    )
  }
  return value
}

function assertIdentifier(value, label = 'identifiant') {
  if (typeof value !== 'string' || !IDENT_RE.test(value)) {
    throw new CliError(`${label} invalide : "${value}"`)
  }
  return value
}

function assertQualified(value, label = 'nom qualifié') {
  if (typeof value !== 'string' || !QUALIFIED_RE.test(value)) {
    throw new CliError(`${label} invalide : "${value}" (attendu : namespace.Entité)`)
  }
  return value
}

function assertNumericStrategy(value = 'preserve') {
  if (!NUMERIC_STRATEGIES.includes(value)) {
    throw new CliError(`--numeric-strategy invalide : "${value}" (${NUMERIC_STRATEGIES.join('|')})`)
  }
  return value
}

function assertCdsPath(value, label = 'chemin') {
  if (typeof value !== 'string' || !/^[\w./-]+\.cds$/.test(value) || value.includes('..')) {
    throw new CliError(`${label} invalide : "${value}" (fichier .cds relatif au projet attendu)`)
  }
  return value
}

function parseList(value) {
  if (!value) return []
  return String(value)
    .split(/[\s,]+/) // PowerShell transforme `a,b` non quoté en « a b »
    .map((item) => item.trim())
    .filter(Boolean)
}

function parseActions(value) {
  return parseList(value).map((action) => assertIdentifier(action, 'action'))
}

module.exports = {
  assertName,
  assertIdentifier,
  assertQualified,
  assertNumericStrategy,
  assertCdsPath,
  parseList,
  parseActions,
  NUMERIC_STRATEGIES
}
