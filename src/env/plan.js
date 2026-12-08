const { DATABASES } = require('./environmentSpec')

const needsQuote = /[^\w./:=@+-]/

/** Rendu lisible d'une commande (affichage seulement : l'exécution passe par un tableau d'arguments). */
const formatCommand = (args) =>
  ['cds', ...args.map((arg) => (needsQuote.test(arg) ? JSON.stringify(arg) : arg))].join(' ')

function dataArguments(data) {
  const args = ['add', 'data']
  if (data.records !== undefined) args.push('--records', String(data.records))
  if (data.contentType) args.push('--content-type', data.contentType)
  if (data.filter) args.push('--filter', String(data.filter))
  if (data.out) args.push('--out', data.out)
  if (data.keysOnly) args.push('--keys-only')
  return args
}

/**
 * Commandes officielles `cds add <feature> --for <profile>` correspondant à la spécification.
 * `amsSupportsFor` : résultat de la détection dans `cds add --help` local.
 */
function buildCommands(spec, { amsSupportsFor = true } = {}) {
  const profile = spec.profile.name
  const commands = []
  const { database, auth, data } = spec
  if (database.kind !== 'keep' && DATABASES[database.kind]) {
    commands.push(['add', database.kind, '--for', profile])
  }
  if (auth.kind === 'xsuaa') {
    const plan = auth.xsuaa.plan ? ['--plan', auth.xsuaa.plan] : []
    commands.push(['add', 'xsuaa', '--for', profile, ...plan])
  }
  if (auth.kind === 'ias') {
    commands.push(['add', 'ias', '--for', profile])
    if (auth.ams) commands.push(['add', 'ams', ...(amsSupportsFor ? ['--for', profile] : [])])
  }
  if (data.enabled) commands.push(dataArguments(data))
  return commands
}

function userEntry(user) {
  const entry = {}
  if (user.password) entry.password = user.password
  if (user.tenant) entry.tenant = user.tenant
  if (user.roles.length > 0) entry.roles = user.roles
  if (Object.keys(user.attr).length > 0) entry.attr = user.attr
  if (user.features.length > 0) entry.features = user.features
  return entry
}

function authValue(spec) {
  const { kind, users, impl, onlyDeclaredUsers } = spec.auth
  if (kind === 'custom') return { impl }
  if (kind === 'mocked' || kind === 'basic') {
    const value = { kind }
    if (users.length > 0) {
      value.users = Object.fromEntries(users.map((user) => [user.id, userEntry(user)]))
    }
    if (kind === 'basic' || onlyDeclaredUsers) value.users = { ...(value.users ?? {}), '*': false }
    return value
  }
  return { kind }
}

const LOCAL_AUTH_KINDS = ['mocked', 'basic', 'dummy', 'jwt', 'custom']

/** Patchs de configuration CDS { path, value } à fusionner (hors secrets de plateforme). */
function buildPatches(spec) {
  const key = `[${spec.profile.name}]`
  const patches = []
  if (spec.database.kind === 'sqlite') {
    const { mode, file } = spec.database.sqlite
    patches.push({
      path: ['requires', key, 'db'],
      value: { kind: 'sqlite', credentials: { url: mode === 'file' ? file : ':memory:' } }
    })
  }
  if (LOCAL_AUTH_KINDS.includes(spec.auth.kind)) {
    patches.push({ path: ['requires', 'auth', key], value: authValue(spec) })
  }
  return patches
}

/** Autre emplacement qui définirait déjà l'auth du profil (risque de configuration ambiguë). */
const shadowAuthPath = (spec) => ['requires', `[${spec.profile.name}]`, 'auth']

module.exports = { buildCommands, buildPatches, formatCommand, shadowAuthPath }
