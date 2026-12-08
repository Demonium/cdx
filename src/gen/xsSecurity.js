const { CliError } = require('../core/errors')
const { readJson } = require('../core/project')

const XS_FILE = 'xs-security.json'
const SCOPE_PREFIX = '$XSAPPNAME.'
// rôles CAP pseudo : n'ont ni scope ni role-template XSUAA
const PSEUDO_ROLES = new Set(['authenticated-user', 'any', 'system-user', 'internal-user'])

const isSimpleRole = (role) => !PSEUDO_ROLES.has(role)

/** Nom d'application XSUAA dérivé du nom du package (alphanumérique, tirets, underscores). */
function appNameFrom(packageName) {
  const cleaned = String(packageName ?? 'cap-app').replace(/[^A-Za-z0-9_-]/g, '-')
  return cleaned || 'cap-app'
}

function parseExisting(text, file) {
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new CliError(`${file} n’est pas un JSON valide : ${error.message}`)
  }
}

/** Ajoute un scope + un role-template simple (1 rôle = 1 scope) par rôle, sans doublon. */
function mergeRoles(config, roles) {
  const next = { ...config }
  next.scopes = [...(config.scopes ?? [])]
  next['role-templates'] = [...(config['role-templates'] ?? [])]
  for (const role of roles) {
    const scopeName = `${SCOPE_PREFIX}${role}`
    if (!next.scopes.some((scope) => scope.name === scopeName)) {
      next.scopes.push({ name: scopeName, description: `Rôle ${role}` })
    }
    if (!next['role-templates'].some((template) => template.name === role)) {
      next['role-templates'].push({
        name: role,
        description: `Rôle ${role}`,
        'scope-references': [scopeName]
      })
    }
  }
  return next
}

/**
 * Crée ou met à jour xs-security.json : un scope et un role-template simple par rôle
 * (hors rôles pseudo). Le contenu existant est conservé.
 */
async function ensureXsSecurityRoles(writer, roles) {
  const simple = [...new Set(roles)].filter(isSimpleRole)
  if (simple.length === 0) return []
  const existing = await writer.read(XS_FILE)
  const base =
    existing === null
      ? {
          xsappname: appNameFrom(readJson(`${writer.root}/package.json`, {}).name),
          'tenant-mode': 'dedicated'
        }
      : parseExisting(existing, XS_FILE)
  const merged = mergeRoles(base, simple)
  await writer.write(XS_FILE, JSON.stringify(merged, null, 2), {
    mode: existing === null ? 'create' : 'edit'
  })
  return simple
}

module.exports = { ensureXsSecurityRoles, mergeRoles, isSimpleRole, appNameFrom, XS_FILE }
