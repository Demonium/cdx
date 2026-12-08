const { CliError } = require('../core/errors')

/** Registre des systèmes SAP du projet : connexion seulement, jamais de mot de passe. */
const SYSTEMS_FILE = '.cdx/systems.json'
const SYSTEM_NAME = /^[A-Z][A-Z0-9_]{0,29}$/
const CLIENT = /^\d{3}$/
const ENV_VAR = /^[A-Z_][A-Z0-9_]*$/
const USER = /^[A-Za-z0-9._@-]{1,64}$/
/** HTTP en clair toléré uniquement en local (faux systèmes, tunnels de dev) : TLS sinon. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

const defaultPasswordEnv = (name) => `CDX_SAP_${name}_PASSWORD`

function assertSystemName(raw) {
  const name = String(raw ?? '').toUpperCase()
  if (!SYSTEM_NAME.test(name)) {
    throw new CliError(`Nom de système invalide : "${raw}" (ex. S4D, ECC_QAS).`)
  }
  return name
}

/** URL de base du système : https (http seulement en local), sans identifiants ni requête. */
function normalizeUrl(raw) {
  let url
  try {
    url = new URL(String(raw ?? ''))
  } catch {
    throw new CliError(`URL invalide : "${raw}" (ex. https://s4d.example.com:44300).`)
  }
  const local = LOCAL_HOSTS.has(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new CliError(
      `URL refusée : "${raw}" — HTTPS obligatoire (http seulement pour localhost).`
    )
  }
  if (url.username || url.password) {
    throw new CliError(
      'L’URL ne doit pas contenir d’identifiants : utilise --user et la variable de mot de passe.'
    )
  }
  if (url.search || url.hash) {
    throw new CliError('L’URL du système ne doit avoir ni paramètres ni ancre.')
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}

/** Système validé, prêt à être enregistré (mandant facultatif). */
function buildSystem(name, { url, client, user, passwordEnv }) {
  if (client !== undefined && !CLIENT.test(client)) {
    throw new CliError(`Mandant invalide : "${client}" (3 chiffres, ex. 100).`)
  }
  if (!USER.test(user ?? '')) throw new CliError(`Utilisateur invalide : "${user}".`)
  const env = passwordEnv ?? defaultPasswordEnv(name)
  if (!ENV_VAR.test(env)) {
    throw new CliError(`Variable de mot de passe invalide : "${env}" (ex. CDX_SAP_S4D_PASSWORD).`)
  }
  const system = { url: normalizeUrl(url), user, passwordEnv: env }
  return client === undefined ? system : { ...system, client }
}

/** Lit et revalide le registre (fichier éditable à la main : entrée externe). */
async function readSystems(writer) {
  const text = await writer.read(SYSTEMS_FILE)
  if (text === null) return {}
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new CliError(`${SYSTEMS_FILE} illisible : ${error.message}`)
  }
  const entries = Object.entries(parsed?.systems ?? {})
  return Object.fromEntries(
    entries.map(([name, system]) => [assertSystemName(name), buildSystem(name, system ?? {})])
  )
}

const sortedByKey = (object) =>
  Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)))

async function saveSystem(writer, name, system) {
  const systems = sortedByKey({ ...(await readSystems(writer)), [name]: system })
  const existed = (await writer.read(SYSTEMS_FILE)) !== null
  await writer.write(SYSTEMS_FILE, JSON.stringify({ systems }, null, 2), {
    mode: existed ? 'edit' : 'create'
  })
}

module.exports = {
  SYSTEMS_FILE,
  assertSystemName,
  buildSystem,
  readSystems,
  saveSystem,
  defaultPasswordEnv
}
