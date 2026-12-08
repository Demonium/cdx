const { CliError } = require('../core/errors')
const { trustSystemCertificates } = require('./trustStore')

/** Catalogues SAP Gateway : services OData V2 (SEGW) et V4 (RAP). */
const V2_CATALOG = '/sap/opu/odata/IWFND/CATALOGSERVICE;v=2/ServiceCollection'
const V4_CATALOG = '/sap/opu/odata4/iwfnd/config/default/iwfnd/catalog/0002/ServiceGroups'
const TIMEOUT_MS = 30000
const UNAUTHORIZED = 401
const FORBIDDEN = 403
/** Le nom du service devient un nom de fichier (srv/external/<id>.edmx) : jeu de caractères sûr. */
const SERVICE_ID = /^[A-Za-z0-9_.-]{1,120}$/

class SapHttpError extends CliError {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const basicAuth = (user, password) =>
  `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`

/** GET authentifié (TLS vérifié, délai borné) ; le mot de passe ne quitte jamais cet appel. */
async function sapGet(system, password, pathname, { params = {}, accept }) {
  const url = new URL(`${system.url}${pathname}`)
  if (system.client) url.searchParams.set('sap-client', system.client)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  trustSystemCertificates()
  let response
  try {
    response = await fetch(url, {
      headers: { Authorization: basicAuth(system.user, password), Accept: accept },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch (error) {
    throw new CliError(
      `Système injoignable (${url.origin}) : ${error.cause?.message ?? error.message}`
    )
  }
  if (!response.ok) {
    throw new SapHttpError(response.status, `HTTP ${response.status} sur ${url.pathname}`)
  }
  return response.text()
}

function parseJson(text, what) {
  try {
    return JSON.parse(text)
  } catch {
    throw new CliError(`Réponse ${what} illisible (JSON attendu).`)
  }
}

const asArray = (value) => (Array.isArray(value) ? value : [])
const asString = (value) => (typeof value === 'string' ? value : '')
/** Chemin du service sans slash final (ServiceUrl V2 est absolue, V4 relative). */
const servicePath = (serviceUrl) =>
  new URL(serviceUrl, 'http://placeholder').pathname.replace(/\/+$/, '')

function service(version, id, description, serviceUrl) {
  if (!SERVICE_ID.test(id) || !serviceUrl) return null
  return { key: `${version}:${id}`, id, version, description, path: servicePath(serviceUrl) }
}

function parseV2(json) {
  return asArray(json?.d?.results).map((entry) =>
    service(
      'v2',
      asString(entry?.TechnicalServiceName),
      asString(entry?.Description) || asString(entry?.Title),
      asString(entry?.ServiceUrl)
    )
  )
}

function parseV4(json) {
  return asArray(json?.value).flatMap((group) =>
    asArray(group?.DefaultSystem?.Services).map((entry) =>
      service(
        'v4',
        asString(entry?.ServiceId),
        asString(entry?.Description),
        asString(entry?.ServiceUrl)
      )
    )
  )
}

const CATALOGS = {
  v2: { path: V2_CATALOG, params: { $format: 'json' }, parse: parseV2 },
  v4: {
    path: V4_CATALOG,
    params: { $expand: 'DefaultSystem($expand=Services)', $format: 'json' },
    parse: parseV4
  }
}

const authError = (name, system, status) =>
  new CliError(
    `Authentification refusée par ${name} (HTTP ${status}) : vérifie l’utilisateur ${system.user} ` +
      `et la variable ${system.passwordEnv}.`
  )

/**
 * Services des catalogues demandés, fusionnés et triés. Un catalogue indisponible (ex. pas de V4
 * sur un vieux système) est signalé et ignoré ; un refus d'authentification arrête tout.
 */
async function listServices(name, system, password, { versions, warn }) {
  const services = []
  let reached = 0
  for (const version of versions) {
    const catalog = CATALOGS[version]
    try {
      const text = await sapGet(system, password, catalog.path, {
        params: catalog.params,
        accept: 'application/json'
      })
      services.push(...catalog.parse(parseJson(text, `du catalogue ${version}`)).filter(Boolean))
      reached++
    } catch (error) {
      if ([UNAUTHORIZED, FORBIDDEN].includes(error.status))
        throw authError(name, system, error.status)
      warn(`catalogue OData ${version.toUpperCase()} indisponible (${error.message})`)
    }
  }
  if (reached === 0) throw new CliError(`Aucun catalogue OData accessible sur ${name}.`)
  return services.sort((a, b) => a.key.localeCompare(b.key))
}

/** $metadata (EDMX) du service, vérifié avant d'être confié à cds import. */
async function fetchMetadata(name, system, password, svc) {
  let text
  try {
    text = await sapGet(system, password, `${svc.path}/$metadata`, { accept: 'application/xml' })
  } catch (error) {
    if ([UNAUTHORIZED, FORBIDDEN].includes(error.status))
      throw authError(name, system, error.status)
    throw error
  }
  if (!/<edmx:Edmx\b/.test(text)) throw new CliError(`$metadata de ${svc.id} : EDMX attendu.`)
  return text
}

module.exports = { listServices, fetchMetadata }
