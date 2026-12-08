/**
 * Table de routage du proxy de dev : /<SYSTEME>/sap/opu/odata… → <url du système>/sap/opu/odata…
 * et surcharges CDS_CONFIG qui redirigent les services importés vers ce proxy.
 */
const DEV_PROFILE = '[development]'
/** Seuls les chemins OData Gateway (V2 et V4) passent : le proxy n'ouvre pas tout le système. */
const ODATA_PREFIXES = ['/sap/opu/odata/', '/sap/opu/odata4/']
const SYSTEM_SEGMENT = /^\/([A-Z][A-Z0-9_]{0,29})(\/.*)$/

class RouteError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/** URL déclarée pour le service : profil development d'abord, sinon credentials de base. */
const declaredUrl = (entry) =>
  entry?.[DEV_PROFILE]?.credentials?.url ?? entry?.credentials?.url ?? null

/** Système dont l'URL préfixe celle du service (le plus long préfixe gagne). */
function systemFor(systems, url) {
  return Object.entries(systems)
    .filter(([, system]) => url === system.url || url.startsWith(`${system.url}/`))
    .sort(([, a], [, b]) => b.url.length - a.url.length)
    .map(([name]) => name)[0]
}

/**
 * Services de cds.requires rattachés à un système enregistré, et leur surcharge : l'URL pointe
 * sur le proxy, sans authentification côté CAP (le proxy l'ajoute ; aucun secret dans CDS_CONFIG).
 */
function buildBindings(systems, requires, proxyOrigin) {
  const bindings = []
  for (const [service, entry] of Object.entries(requires ?? {})) {
    const url = declaredUrl(entry)
    const system = typeof url === 'string' ? systemFor(systems, url) : undefined
    if (!system) continue
    const rest = url.slice(systems[system].url.length)
    bindings.push({ service, system, url: `${proxyOrigin}/${system}${rest}` })
  }
  return bindings.sort((a, b) => a.service.localeCompare(b.service))
}

function cdsOverrides(bindings) {
  const requires = Object.fromEntries(
    bindings.map(({ service, url }) => [
      service,
      { credentials: { url, authentication: 'NoAuthentication' } }
    ])
  )
  return { requires }
}

function decodedPath(pathname) {
  try {
    return decodeURIComponent(pathname)
  } catch {
    throw new RouteError(400, 'Chemin mal encodé.')
  }
}

/** Requête entrante → URL cible chez SAP (mandant du système imposé) ; refuse tout le reste. */
function resolveTarget(systems, rawUrl) {
  const incoming = new URL(rawUrl, 'http://proxy.local')
  const match = incoming.pathname.match(SYSTEM_SEGMENT)
  if (!match) throw new RouteError(404, 'Chemin attendu : /<SYSTEME>/sap/opu/odata…')
  const [, name, rest] = match
  const system = systems[name]
  if (!system) throw new RouteError(404, `Système ${name} absent de .cdx/systems.json.`)
  const decoded = decodedPath(rest)
  if (decoded.includes('..') || decoded.includes('\\')) {
    throw new RouteError(400, 'Chemin refusé.')
  }
  if (!ODATA_PREFIXES.some((prefix) => decoded.startsWith(prefix))) {
    throw new RouteError(403, 'Seuls les services OData (/sap/opu/odata, /sap/opu/odata4).')
  }
  const target = new URL(`${system.url}${rest}${incoming.search}`)
  if (system.client) target.searchParams.set('sap-client', system.client)
  return { name, system, target }
}

module.exports = { buildBindings, cdsOverrides, resolveTarget, RouteError, ODATA_PREFIXES }
