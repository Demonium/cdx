const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('../core/errors')
const { parseList } = require('../core/validate')
const { normalizeSpec, safeRelative } = require('./environmentSpec')

const toInt = (value, label) => {
  if (value === undefined) return undefined
  if (!/^\d+$/.test(String(value))) throw new CliError(`${label} doit être un entier.`)
  return Number(value)
}

/** `id[:motDePasse[:tenant[:rôle1,rôle2]]]` → utilisateur simulé. */
function parseUser(text) {
  const [id, password, tenant, roles] = String(text).split(':')
  return {
    id,
    password: password || undefined,
    tenant: tenant || undefined,
    roles: parseList(roles)
  }
}

/** Charge une EnvironmentSpec JSON située dans le projet (--spec). */
function readSpecFile(root, file) {
  const relative = safeRelative(root, file)
  if (!relative) throw new CliError(`--spec invalide : "${file}" (fichier dans le projet).`)
  try {
    return JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'))
  } catch (error) {
    throw new CliError(`--spec illisible : ${error.message}`)
  }
}

function dataFromOptions(opts) {
  if (!opts.data) return undefined
  return {
    records: toInt(opts.records, '--records'),
    contentType: opts.contentType,
    filter: opts.filter,
    out: opts.out,
    keysOnly: Boolean(opts.keysOnly)
  }
}

/** Construit la spécification depuis les options CLI (mode non interactif / pré-remplissage). */
function specFromOptions(root, opts) {
  const base = opts.spec ? readSpecFile(root, opts.spec) : {}
  const users = (opts.user ?? []).map(parseUser)
  const merged = {
    profile: {
      ...base.profile,
      ...(opts.profile && { name: opts.profile }),
      ...(opts.label && { label: opts.label }),
      ...(opts.type && { type: opts.type }),
      ...(opts.description && { description: opts.description })
    },
    database: {
      ...base.database,
      ...(opts.db && { kind: opts.db }),
      sqlite: {
        ...base.database?.sqlite,
        ...(opts.sqliteMode && { mode: opts.sqliteMode }),
        ...(opts.sqliteFile && { file: opts.sqliteFile })
      },
      ...(opts.allowSqliteProduction && { allowSqliteInProduction: true })
    },
    auth: {
      ...base.auth,
      ...(opts.auth && { kind: opts.auth }),
      xsuaa: {
        ...base.auth?.xsuaa,
        ...(opts.xsuaaPlan && { plan: opts.xsuaaPlan }),
        ...(opts.tenantMode && { tenantMode: opts.tenantMode })
      },
      ...(opts.ams && { ams: true }),
      ...(opts.customImpl && { impl: opts.customImpl }),
      ...(opts.onlyDeclaredUsers && { onlyDeclaredUsers: true }),
      ...(users.length > 0 && { users })
    },
    data: opts.data ? dataFromOptions(opts) : base.data
  }
  return normalizeSpec(merged)
}

module.exports = { specFromOptions, parseUser }
