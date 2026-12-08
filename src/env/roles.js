// pseudo-rôles CAP : ne sont pas des rôles applicatifs
const PSEUDO_ROLES = new Set(['authenticated-user', 'any', 'system-user', 'internal-user'])

const asArray = (value) => (Array.isArray(value) ? value : value === undefined ? [] : [value])

function collectFrom(node, roles) {
  asArray(node['@requires']).forEach((role) => typeof role === 'string' && roles.add(role))
  asArray(node['@restrict']).forEach((rule) => {
    asArray(rule?.to).forEach((role) => typeof role === 'string' && roles.add(role))
  })
}

/**
 * Rôles applicatifs déclarés dans un CSN (`@requires`, `@restrict[].to`), au niveau des
 * définitions, de leurs éléments et de leurs actions. Les pseudo-rôles sont exclus.
 */
function discoverRoles(csn) {
  const roles = new Set()
  for (const definition of Object.values(csn?.definitions ?? {})) {
    collectFrom(definition, roles)
    for (const child of [
      ...Object.values(definition.elements ?? {}),
      ...Object.values(definition.actions ?? {})
    ]) {
      collectFrom(child, roles)
    }
  }
  return [...roles].filter((role) => !PSEUDO_ROLES.has(role)).sort()
}

module.exports = { discoverRoles }
