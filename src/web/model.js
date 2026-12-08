const { loadModel } = require('../cds/model')
const { normalizeEntity } = require('../cds/normalize')
const { listServices } = require('../commands/action')

const MANAGED_FIELDS = ['createdAt', 'createdBy', 'modifiedAt', 'modifiedBy']
const SKIPPED_TYPES = new Set(['cds.LargeString', 'cds.LargeBinary', 'cds.Binary'])
const TITLE_CANDIDATES = ['name', 'title', 'label', 'code']

/** "unitPrice" → "Unit Price" (libellé par défaut d'une colonne). */
function humanize(name) {
  const spaced = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')
  return spaced.replace(/\b\w/g, (letter) => letter.toUpperCase())
}

const isDisplayable = (field) =>
  field.kind === 'scalar' &&
  !field.virtual &&
  !field.fkOf &&
  !MANAGED_FIELDS.includes(field.name) &&
  !SKIPPED_TYPES.has(field.cdsType) &&
  !(field.key && field.cdsType === 'cds.UUID')

/** Entité de service décrite pour la génération de l'UI (champs affichables, titre, brouillon). */
function describeEntity(service, exposed, normalized) {
  const fields = normalized.fields.filter(isDisplayable)
  const names = fields.map((field) => field.name)
  const title = TITLE_CANDIDATES.find((candidate) => names.includes(candidate)) ?? names[0]
  const description = names.find((name) => name !== title && TITLE_CANDIDATES.includes(name))
  const [key] = normalized.keys
  const keyField = normalized.fields.find((field) => field.name === key)
  return {
    service: service.name,
    name: exposed.name,
    fqn: exposed.target,
    fields,
    title,
    description,
    managed: normalized.fields.filter((field) => MANAGED_FIELDS.includes(field.name)),
    draftable: normalized.keys.length === 1 && keyField?.cdsType === 'cds.UUID'
  }
}

function servicePathOf(csn, name) {
  const declared = csn.definitions?.[name]?.['@path']
  const path = String(declared ?? name.replace(/Service$/, '').toLowerCase())
  return `/${path.replace(/^\/+|\/+$/g, '')}/`
}

/** Services du projet avec leur URI OData et leurs entités décrites ; `only` filtre par nom. */
async function loadWebModel(root, only = []) {
  const csn = await loadModel(root)
  return listServices(csn)
    .filter((service) => only.length === 0 || only.includes(service.name))
    .map((service) => ({
      name: service.name,
      uri: servicePathOf(csn, service.name),
      entities: service.entities.map((exposed) =>
        describeEntity(service, exposed, normalizeEntity(csn, exposed.target))
      )
    }))
    .filter((service) => service.entities.length > 0)
}

module.exports = { loadWebModel, describeEntity, humanize, MANAGED_FIELDS }
