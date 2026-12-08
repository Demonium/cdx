const { CliError } = require('../../core/errors')

const SIZE = /^[1-9]\d{0,4}(M|MB|G|GB)$/i
const ROUTE = /^[\w.${}-]+(\/[\w./-]*)?$/
const PARAM_KEY = /^[A-Za-z][\w.-]{0,60}$/
const PARAM_VALUE = /^[\w .:/@${}-]{0,120}$/
const SECRET_KEY = /(pass(word|wd)?|secret|credential|private|token|api[-_]?key|certificat|cert\b)/i
const SECRET_VALUE = /(-----BEGIN|^eyJ[\w-]{10,}|^[A-Za-z0-9+/=]{48,}$)/
const MAX_INSTANCES = 50

/** Services BTP « simples » dont le plan se surcharge sans configuration (service → plan). */
const SIMPLE_SERVICES = { destination: 'lite', connectivity: 'lite', 'application-logs': 'lite' }

const list = (value) => (Array.isArray(value) ? value : value ? [value] : [])

function size(value, name) {
  if (value === undefined) return undefined
  if (!SIZE.test(String(value)))
    throw new CliError(`--${name} invalide : "${value}" (ex. 512M, 1G).`)
  return String(value).toUpperCase().replace(/B$/, '')
}

function instances(value) {
  if (value === undefined) return undefined
  const count = Number(value)
  if (!Number.isInteger(count) || count < 1 || count > MAX_INSTANCES) {
    throw new CliError(`--instances invalide : "${value}" (entier de 1 à ${MAX_INSTANCES}).`)
  }
  return count
}

function route(value) {
  if (!ROUTE.test(value) || !(value.includes('.') || value.includes('${'))) {
    throw new CliError(`--route invalide : "${value}" (ex. app-qua.example.com).`)
  }
  return value
}

/** `cle=valeur` → paramètre de descripteur ; jamais de secret (clé ou valeur suspecte). */
function parameter(entry) {
  const at = String(entry).indexOf('=')
  const key = at < 0 ? '' : entry.slice(0, at)
  const value = at < 0 ? '' : entry.slice(at + 1)
  if (!PARAM_KEY.test(key) || !PARAM_VALUE.test(value)) {
    throw new CliError(`--param invalide : "${entry}" (forme cle=valeur simple).`)
  }
  if (SECRET_KEY.test(key) || SECRET_VALUE.test(value)) {
    throw new CliError(
      `--param "${key}" refusé : aucun secret dans un .mtaext (utiliser un binding).`
    )
  }
  return [key, value]
}

function services(values) {
  const unknown = values.filter((name) => !SIMPLE_SERVICES[name])
  if (unknown.length > 0) {
    throw new CliError(
      `Service BTP inconnu : ${unknown.join(', ')} (${Object.keys(SIMPLE_SERVICES).join('|')}).`
    )
  }
  return values
}

/** Options CLI du .mtaext → structure validée (aucune valeur libre n'atteint le fichier sans contrôle). */
function parseMtaOptions(opts = {}) {
  return {
    file: opts.mtaext,
    pattern: opts.mtaextPattern,
    skip: opts.mtaext === false,
    createMta: Boolean(opts.createMta),
    memory: size(opts.memory, 'memory'),
    disk: size(opts.disk, 'disk'),
    instances: instances(opts.instances),
    routes: list(opts.route).map(route),
    params: Object.fromEntries(list(opts.param).map(parameter)),
    btpServices: services(list(opts.btpServices).flatMap((v) => String(v).split(',')))
  }
}

module.exports = { parseMtaOptions, SIMPLE_SERVICES, SECRET_KEY, SECRET_VALUE }
