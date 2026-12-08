const { CliError } = require('../core/errors')
const { maskComments, appendBlock } = require('../cds/cdsEdit')

const OPERATIONS = ['READ', 'CREATE', 'UPDATE', 'DELETE']
const DEFAULT_RULE = '*=authenticated-user'
const ROLE_RE = /^[A-Za-z0-9_.-]+$/
const NEWLINE = String.fromCharCode(10)

const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
const split = (text) => text.split(/[\s,]+/).filter(Boolean)

/** `CREATE,UPDATE=admin,manager` → { ops: ['CREATE','UPDATE'], roles: ['admin','manager'] }. */
function parseRule(text) {
  const [rawOps, rawRoles, ...extra] = String(text).split('=')
  if (!rawRoles || extra.length > 0) {
    throw new CliError(
      `--restrict invalide : "${text}" (format OPS=rôles, ex. CREATE,UPDATE=admin)`
    )
  }
  const ops = split(rawOps.toUpperCase().replace('*', OPERATIONS.join(',')))
  const unknown = ops.find((op) => !OPERATIONS.includes(op))
  if (unknown || ops.length === 0) {
    throw new CliError(
      `--restrict : opération inconnue "${unknown}" (${OPERATIONS.join(', ')} ou *)`
    )
  }
  const roles = split(rawRoles)
  const badRole = roles.find((role) => !ROLE_RE.test(role))
  if (badRole || roles.length === 0) throw new CliError(`--restrict : rôle invalide "${badRole}"`)
  return { ops: [...new Set(ops)], roles }
}

/** `--restrict` sans valeur (true) = règle par défaut ; sinon liste de règles OPS=rôles. */
function parseRestrictRules(values) {
  if (values === true) return [parseRule(DEFAULT_RULE)]
  return [values ?? []].flat().map((value) => parseRule(value === true ? DEFAULT_RULE : value))
}

const list = (items) => `[${items.map((item) => `'${item}'`).join(', ')}]`

/** Bloc `annotate Service.Entity with @restrict: [ … ];`. */
function restrictBlock(serviceName, entityName, rules) {
  const lines = rules.map((rule) => `  { grant: ${list(rule.ops)}, to: ${list(rule.roles)} }`)
  return [
    `annotate ${serviceName}.${entityName} with @restrict: [`,
    lines.join(`,${NEWLINE}`),
    '];'
  ].join(NEWLINE)
}

function closingBracket(masked, openIndex) {
  let depth = 0
  for (let i = openIndex; i < masked.length; i++) {
    if (masked[i] === '[') depth++
    if (masked[i] === ']' && --depth === 0) return i
  }
  return -1
}

/**
 * Ajoute ou remplace le bloc @restrict d'une entité de service dans son .cds.
 * Un bloc déjà présent est remplacé (relancer avec d'autres rôles met à jour).
 */
async function ensureRestrict(writer, cdsFile, serviceName, entityName, rules) {
  const existing = await writer.read(cdsFile)
  if (existing === null || rules.length === 0) return 'skipped'
  const block = restrictBlock(serviceName, entityName, rules)
  const target = `${escapeRe(serviceName)}\\.${escapeRe(entityName)}`
  const head = new RegExp(`annotate\\s+${target}\\s+with\\s+@restrict\\s*:\\s*\\[`)
  const masked = maskComments(existing)
  const found = masked.match(head)
  if (!found) return writer.write(cdsFile, appendBlock(existing, block), { mode: 'edit' })
  const close = closingBracket(masked, found.index + found[0].length - 1)
  if (close === -1) {
    throw new CliError(`@restrict de ${serviceName}.${entityName} : crochets non appariés.`)
  }
  const end = existing[close + 1] === ';' ? close + 2 : close + 1
  const next = existing.slice(0, found.index) + block + existing.slice(end)
  return writer.write(cdsFile, next, { mode: 'edit' })
}

/** `--restrict` d'une action : "admin,manager" (ou sans valeur = authenticated-user). */
function parseRoles(value) {
  if (value === true || value === undefined) return ['authenticated-user']
  const roles = split(String(value))
  const bad = roles.find((role) => !ROLE_RE.test(role))
  if (bad || roles.length === 0) throw new CliError(`--restrict : rôle invalide "${bad ?? value}"`)
  return [...new Set(roles)]
}

function actionRestrictBlock(serviceName, entityName, action, roles) {
  return [
    `annotate ${serviceName}.${entityName} actions {`,
    `  ${action} @(requires: ${list(roles)});`,
    '};'
  ].join(NEWLINE)
}

/** Ajoute ou remplace `@requires` d'une action liée (bloc annotate dédié à cette action). */
async function ensureActionRestrict(writer, cdsFile, serviceName, entityName, action, roles) {
  const existing = await writer.read(cdsFile)
  if (existing === null) return 'skipped'
  const block = actionRestrictBlock(serviceName, entityName, action, roles)
  const target = `${escapeRe(serviceName)}${String.raw`\.`}${escapeRe(entityName)}`
  const body = String.raw`\s*@\(requires:\s*\[[^\]]*\]\)\s*;?\s*\}\s*;`
  const own = new RegExp(
    String.raw`annotate\s+` + target + String.raw`\s+actions\s*\{\s*` + escapeRe(action) + body
  )
  const found = maskComments(existing).match(own)
  const next = found
    ? existing.slice(0, found.index) + block + existing.slice(found.index + found[0].length)
    : appendBlock(existing, block)
  return writer.write(cdsFile, next, { mode: 'edit' })
}

module.exports = {
  parseRoles,
  ensureActionRestrict,
  parseRestrictRules,
  restrictBlock,
  ensureRestrict,
  DEFAULT_RULE,
  OPERATIONS
}
