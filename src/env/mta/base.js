const fs = require('node:fs')
const path = require('node:path')
const YAML = require('yaml')
const { CliError } = require('../../core/errors')

const BASE_FILE = 'mta.yaml'

/** Service BTP d'une ressource MTA (`parameters.service`), ou son type pour un conteneur HDI. */
function serviceOf(resource) {
  const service = resource.parameters?.service
  if (service) return String(service)
  return resource.type === 'com.sap.xs.hdi-container' ? 'hana' : undefined
}

const named = (list) => (Array.isArray(list) ? list.filter((item) => item?.name) : [])

/**
 * Lit le descripteur MTA de base. Retourne null si `mta.yaml` n'existe pas ;
 * lève une CliError claire si le fichier est illisible ou sans ID / _schema-version.
 */
function readBaseMta(root) {
  const file = path.join(root, BASE_FILE)
  if (!fs.existsSync(file)) return null
  const document = YAML.parseDocument(fs.readFileSync(file, 'utf8'))
  if (document.errors.length > 0) {
    throw new CliError(`${BASE_FILE} illisible : ${document.errors[0].message.split('\n')[0]}`)
  }
  const data = document.toJS() ?? {}
  if (!data.ID || !data['_schema-version']) {
    throw new CliError(`${BASE_FILE} invalide : ID et _schema-version sont requis.`)
  }
  return {
    file: BASE_FILE,
    id: String(data.ID),
    version: String(data.version ?? '1.0.0'),
    schemaVersion: String(data['_schema-version']),
    modules: named(data.modules).map((m) => ({ name: String(m.name), type: String(m.type ?? '') })),
    resources: named(data.resources).map((r) => ({
      name: String(r.name),
      type: String(r.type ?? ''),
      service: serviceOf(r)
    }))
  }
}

module.exports = { readBaseMta, BASE_FILE }
