const { parseList } = require('../core/validate')
const {
  PROFILE_TYPES,
  DATABASES,
  AUTHS,
  XSUAA_PLANS,
  TENANT_MODES,
  CONTENT_TYPES,
  normalizeSpec,
  validateSpec,
  usesMockUsers
} = require('./environmentSpec')

const NEW_PROFILE = '__new__'
const KEEP = 'keep'
const PROFILE_PATTERN = /^\[(.+)\]$/

const profileOf = (key) => key.match(PROFILE_PATTERN)?.[1]

/** Profils déjà présents dans la configuration (`requires["[p]"]`, `requires.db["[p]"]`…). */
function existingProfiles(cdsRoot) {
  const found = new Set()
  for (const [key, value] of Object.entries(cdsRoot?.requires ?? {})) {
    const own = profileOf(key)
    if (own) found.add(own)
    if (value && typeof value === 'object') {
      Object.keys(value).forEach((inner) => profileOf(inner) && found.add(profileOf(inner)))
    }
  }
  return [...found].sort()
}

const notEmpty = (message) => (value) => (String(value).trim() === '' ? message : true)

async function stepProfile(p, base, profiles) {
  let name = base.profile.name
  if (!name && profiles.length > 0) {
    const choice = await p.select('Profil CAP', [
      { name: 'Créer un nouveau profil', value: NEW_PROFILE },
      ...profiles.map((profile) => ({ name: `${profile} (existant)`, value: profile }))
    ])
    if (choice !== NEW_PROFILE) name = choice
  }
  name ||= await p.input('Nom technique du profil', undefined, notEmpty('Nom requis'))
  const label = await p.input('Libellé', base.profile.label || name)
  const defaultType = PROFILE_TYPES.includes(name) ? name : 'custom'
  const type = await p.select('Type de profil', PROFILE_TYPES, base.profile.type || defaultType)
  const description = await p.input('Description (facultative)', base.profile.description)
  return { name, label, type, description }
}

async function stepDatabase(p, profile) {
  const choices = [
    { name: 'Ne pas modifier / configuration existante', value: KEEP },
    ...Object.entries(DATABASES).map(([value, info]) => ({
      name: `${info.label}${info.hint ? ` — ${info.hint}` : ''}`,
      value
    }))
  ]
  const kind = await p.select(
    'Base de données',
    choices,
    profile.type === 'production' ? 'hana' : KEEP
  )
  const database = { kind, sqlite: { mode: 'memory', file: 'db.sqlite' } }
  if (kind !== 'sqlite') return database
  const modes = [
    { name: 'Mémoire (:memory:)', value: 'memory' },
    { name: 'Fichier persistant', value: 'file' }
  ]
  database.sqlite.mode = await p.select('SQLite', modes, 'memory')
  if (database.sqlite.mode === 'file')
    database.sqlite.file = await p.input('Fichier SQLite', 'db.sqlite')
  return database
}

async function stepAuth(p) {
  const choices = [
    { name: 'Configuration CAP par défaut / ne pas modifier', value: KEEP },
    ...Object.entries(AUTHS).map(([value, info]) => ({ name: info.label, value }))
  ]
  const kind = await p.select('Authentification', choices, KEEP)
  const auth = { kind, xsuaa: {}, users: [] }
  if (kind === 'xsuaa') {
    auth.xsuaa.plan = await p.select('Plan XSUAA', XSUAA_PLANS, 'application')
    auth.xsuaa.tenantMode = await p.select('Tenant mode', TENANT_MODES, 'dedicated')
  }
  if (kind === 'ias') auth.ams = await p.confirm('Autorisation avec AMS ?', false)
  if (kind === 'custom') auth.impl = await p.input('Fichier d’implémentation', 'srv/custom-auth.js')
  return auth
}

/** `Clé=v1,v2;Clé2=v` → { Clé: ['v1','v2'], Clé2: ['v'] }. */
function parseAttributes(text) {
  const attr = {}
  for (const part of String(text ?? '').split(';')) {
    const [key, values] = part.split('=')
    if (key && values) attr[key.trim()] = parseList(values)
  }
  return attr
}

async function askUser(p, roles, withPassword) {
  const id = await p.input('Identifiant (vide pour terminer)', '')
  if (!id) return null
  const password = withPassword ? await p.input('Mot de passe de développement', '') : undefined
  const tenant = await p.input('Tenant (facultatif)', '')
  const chosen = roles.length > 0 ? await p.checkbox('Rôles CAP', roles) : []
  const extra = parseList(await p.input('Autres rôles (séparés par des virgules)', ''))
  const attr = parseAttributes(await p.input('Attributs (Clé=v1,v2;Clé2=v)', ''))
  const features = parseList(await p.input('Feature toggles (séparés par des virgules)', ''))
  return { id, password, tenant, roles: [...chosen, ...extra], attr, features }
}

async function stepUsers(p, auth, roles) {
  const users = []
  for (let user = await askUser(p, roles, auth.kind === 'basic'); user;) {
    users.push(user)
    user = await askUser(p, roles, auth.kind === 'basic')
  }
  const restrict =
    auth.kind === 'mocked' && users.length > 0
      ? await p.confirm('Limiter les connexions aux seuls comptes déclarés ?', false)
      : false
  return { users, onlyDeclaredUsers: restrict }
}

async function stepData(p) {
  const note = 'Données d’entités CDS (pas des comptes d’authentification)'
  if (!(await p.confirm(`Générer des données de test ? ${note}`, false))) return undefined
  const data = {}
  const records = await p.input('Nombre d’enregistrements (vide = défaut)', '')
  if (records) data.records = Number(records)
  data.contentType = await p.select('Format', CONTENT_TYPES, 'csv')
  data.filter = (await p.input('Filtre d’entités (vide = toutes)', '')) || undefined
  data.out = (await p.input('Dossier de sortie (vide = défaut)', '')) || undefined
  data.keysOnly = await p.confirm('Clés uniquement ?', false)
  return data
}

/** Assistant en 5 étapes : profil → base → authentification → utilisateurs → données. */
async function runWizard(ctx, base, { roles = [], profiles = [] } = {}) {
  const p = ctx.prompter
  const profile = await stepProfile(p, normalizeSpec(base), profiles)
  const database = await stepDatabase(p, profile)
  const auth = await stepAuth(p)
  if (usesMockUsers(normalizeSpec({ profile, auth })))
    Object.assign(auth, await stepUsers(p, auth, roles))
  const data = await stepData(p)
  const spec = normalizeSpec({ profile, database, auth, data })
  validateSpec(spec, ctx.root).errors.forEach((error) => ctx.out.error(error))
  return spec
}

module.exports = { runWizard, existingProfiles, parseAttributes }
