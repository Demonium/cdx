const path = require('node:path')
const { CliError } = require('../core/errors')

/** Types de profil proposés à l'étape 1. */
const PROFILE_TYPES = ['development', 'test', 'hybrid', 'staging', 'production', 'custom']
const PROFILE_NAME = /^[a-z][a-z0-9_-]{0,30}$/i
const USER_ID = /^[\w.@+-]{1,64}$/
const ROLE_NAME = /^[\w.-]{1,64}$/
const KEY_NAME = /^[\w.-]{1,64}$/
const FILE_NAME = /^[\w][\w./-]{0,100}$/
const FILTER = /^[\w.^$*+?()|[\]\\ -]{1,100}$/
const MAX_RECORDS = 10000

/** Bases de données (Node.js : H2 n'est jamais proposé). */
const DATABASES = {
  sqlite: { label: 'SQLite', hint: 'recommandé pour development / test' },
  hana: { label: 'SAP HANA Cloud', hint: 'recommandé pour production' },
  'hana-serverless': { label: 'SAP HANA Cloud Serverless', hint: '' },
  postgres: { label: 'PostgreSQL', hint: '' }
}

/** Authentifications : `local` = jamais en production. */
const AUTHS = {
  mocked: { label: 'Mocked', local: true },
  basic: { label: 'Basic (utilisateurs déclarés uniquement)', local: true },
  dummy: { label: 'Dummy (aucun contrôle d’autorisation)', local: true },
  jwt: { label: 'JWT', local: false },
  xsuaa: { label: 'XSUAA', local: false },
  ias: { label: 'IAS', local: false },
  custom: { label: 'Authentification personnalisée', local: false }
}

const XSUAA_PLANS = ['application', 'broker']
const TENANT_MODES = ['dedicated', 'shared']
const CONTENT_TYPES = ['csv', 'json']
const MOCK_AUTHS = ['mocked', 'basic']

const isProductive = (spec) =>
  spec.profile.type === 'production' || spec.profile.name === 'production'
const usesMockUsers = (spec) => MOCK_AUTHS.includes(spec.auth.kind)

/** Chemin relatif sûr (sous la racine du projet), sinon null. */
function safeRelative(root, value) {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) return null
  if (path.isAbsolute(value) || /^[a-zA-Z]:/.test(value)) return null
  const relative = path.relative(root, path.resolve(root, value))
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) return null
  return relative.split(path.sep).join('/')
}

const list = (value) => (Array.isArray(value) ? value.map(String) : [])
const optionalString = (value) => (value === undefined || value === '' ? undefined : String(value))

function normalizeUser(user) {
  return {
    id: String(user.id ?? ''),
    password: optionalString(user.password),
    tenant: optionalString(user.tenant),
    roles: list(user.roles),
    attr: user.attr && typeof user.attr === 'object' ? user.attr : {},
    features: list(user.features)
  }
}

/** Complète une spécification partielle avec les valeurs par défaut. */
function normalizeSpec(input = {}) {
  const profile = input.profile ?? {}
  const name = String(profile.name ?? '')
  return {
    profile: {
      name,
      label: profile.label ? String(profile.label) : name,
      type: profile.type ?? (PROFILE_TYPES.includes(name) ? name : 'custom'),
      description: profile.description ? String(profile.description) : ''
    },
    database: {
      kind: input.database?.kind ?? 'keep',
      sqlite: { mode: 'memory', file: 'db.sqlite', ...(input.database?.sqlite ?? {}) },
      allowSqliteInProduction: Boolean(input.database?.allowSqliteInProduction)
    },
    auth: {
      kind: input.auth?.kind ?? 'keep',
      xsuaa: { plan: undefined, tenantMode: undefined, ...(input.auth?.xsuaa ?? {}) },
      ams: Boolean(input.auth?.ams),
      impl: input.auth?.impl,
      onlyDeclaredUsers: Boolean(input.auth?.onlyDeclaredUsers),
      users: (input.auth?.users ?? []).map(normalizeUser)
    },
    data: input.data ? { ...input.data, enabled: true } : { enabled: false }
  }
}

function checkProfile(spec, errors) {
  const { name, type } = spec.profile
  if (!PROFILE_NAME.test(name)) {
    errors.push(`Nom de profil invalide : "${name}" (lettre puis lettres, chiffres, _ ou -).`)
  }
  if (!PROFILE_TYPES.includes(type)) errors.push(`Type de profil inconnu : "${type}".`)
}

function checkDatabase(spec, root, errors, warnings) {
  const { kind, sqlite, allowSqliteInProduction } = spec.database
  if (kind === 'keep') return
  if (kind === 'h2') errors.push('H2 n’est disponible que pour CAP Java (non supporté ici).')
  else if (!DATABASES[kind]) errors.push(`Base de données inconnue : "${kind}".`)
  if (kind !== 'sqlite') return
  if (isProductive(spec)) {
    const message = 'SQLite en production : base non adaptée (HANA recommandé).'
    if (allowSqliteInProduction) warnings.push(message)
    else errors.push(`${message} Utilise --allow-sqlite-production pour forcer.`)
  }
  if (!['memory', 'file'].includes(sqlite.mode)) errors.push('Mode SQLite : memory | file.')
  if (sqlite.mode === 'file') {
    const safe = FILE_NAME.test(String(sqlite.file)) && safeRelative(root, sqlite.file)
    if (!safe)
      errors.push(`Fichier SQLite invalide : "${sqlite.file}" (doit rester dans le projet).`)
  }
}

function checkUser(spec, user, errors) {
  if (!USER_ID.test(user.id)) errors.push(`Identifiant utilisateur invalide : "${user.id}".`)
  user.roles
    .filter((role) => !ROLE_NAME.test(role))
    .forEach((role) => errors.push(`Rôle invalide : "${role}".`))
  Object.keys(user.attr)
    .filter((key) => !KEY_NAME.test(key))
    .forEach((key) => errors.push(`Attribut invalide : "${key}".`))
  if (spec.auth.kind === 'basic' && !user.password) {
    errors.push(`Mot de passe de développement requis pour "${user.id}" (auth basic).`)
  }
}

function checkUsers(spec, errors) {
  if (!usesMockUsers(spec)) return
  const seen = new Set()
  for (const user of spec.auth.users) {
    checkUser(spec, user, errors)
    if (seen.has(user.id)) errors.push(`Utilisateur en double : "${user.id}".`)
    seen.add(user.id)
  }
}

function checkXsuaa({ xsuaa }, errors, warnings) {
  if (xsuaa.plan && !XSUAA_PLANS.includes(xsuaa.plan))
    errors.push('Plan XSUAA : application | broker.')
  if (xsuaa.tenantMode && !TENANT_MODES.includes(xsuaa.tenantMode)) {
    errors.push('Tenant mode : dedicated | shared.')
  }
  warnings.push('Un plan XSUAA "application" ne peut pas être converti ensuite en plan "broker".')
}

function checkAuth(spec, root, errors, warnings) {
  const { kind, impl, users } = spec.auth
  if (kind === 'keep') return
  if (!AUTHS[kind]) return void errors.push(`Authentification inconnue : "${kind}".`)
  if (AUTHS[kind].local && isProductive(spec)) {
    errors.push(`"${kind}" est réservé aux profils non productifs (profil ${spec.profile.name}).`)
  }
  if (users.length > 0 && !usesMockUsers(spec)) {
    errors.push('Les utilisateurs simulés ne concernent que les authentifications mocked et basic.')
  }
  if (kind === 'dummy') {
    warnings.push('dummy contourne tous les contrôles d’autorisation : jamais hors développement.')
  }
  if (kind === 'xsuaa') checkXsuaa(spec.auth, errors, warnings)
  if (spec.auth.ams && kind !== 'ias') errors.push('AMS n’est proposé qu’avec IAS.')
  if (kind === 'custom') {
    const safe = typeof impl === 'string' && impl.endsWith('.js') && safeRelative(root, impl)
    if (!safe) errors.push(`Implémentation invalide : "${impl}" (fichier .js dans le projet).`)
  }
}

function checkData({ data }, root, errors) {
  if (!data.enabled) return
  const { records, contentType, out, filter } = data
  if (
    records !== undefined &&
    !(Number.isInteger(records) && records > 0 && records <= MAX_RECORDS)
  ) {
    errors.push(`Nombre d’enregistrements : entier entre 1 et ${MAX_RECORDS}.`)
  }
  if (contentType !== undefined && !CONTENT_TYPES.includes(contentType))
    errors.push('Format : csv | json.')
  if (out !== undefined && !safeRelative(root, out))
    errors.push(`Dossier de sortie invalide : "${out}".`)
  if (filter !== undefined && !FILTER.test(String(filter)))
    errors.push('Filtre d’entités invalide.')
}

/** Valide une spécification normalisée → { errors, warnings } (sans effet de bord). */
function validateSpec(spec, root) {
  const errors = []
  const warnings = []
  checkProfile(spec, errors)
  checkDatabase(spec, root, errors, warnings)
  checkAuth(spec, root, errors, warnings)
  checkUsers(spec, errors)
  checkData(spec, root, errors)
  if (spec.profile.type !== 'production') {
    warnings.push('Tout profil autre que "production" active aussi le profil CAP "development".')
  }
  return { errors, warnings }
}

function assertValidSpec(spec, root) {
  const result = validateSpec(spec, root)
  if (result.errors.length > 0) {
    throw new CliError(`Spécification invalide :\n - ${result.errors.join('\n - ')}`)
  }
  return result
}

module.exports = {
  PROFILE_TYPES,
  DATABASES,
  AUTHS,
  XSUAA_PLANS,
  TENANT_MODES,
  CONTENT_TYPES,
  isProductive,
  usesMockUsers,
  safeRelative,
  normalizeSpec,
  validateSpec,
  assertValidSpec
}
