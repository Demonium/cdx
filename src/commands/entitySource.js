const { CliError } = require('../core/errors')
const { findEntity, importedServices } = require('../cds/model')
const { generateConsumer } = require('../connect/consumer')

/**
 * Base d'une nouvelle entité (`add entity --from …`) :
 * - manual : champs saisis ou édités à la main (comportement historique) ;
 * - db     : champs copiés d'une entité existante de db/ (--based-on <fqn>) ;
 * - odata  : entité d'un service OData déjà importé (cds.requires, --odata-service <id>).
 */
const SOURCES = [
  {
    value: 'manual',
    name: 'Manuel : champs saisis ou édités à la main (nouvelle entité dans db/)'
  },
  { value: 'db', name: 'Base de données : champs copiés d’une entité de db/' },
  { value: 'odata', name: 'Service OData : entité d’un service importé (cds.requires)' }
]
const SOURCE_VALUES = SOURCES.map((source) => source.value)

/** Types CDS des éléments → types acceptés par la CLI (cds/fieldSpec). */
const CDS_TO_FIELD = {
  'cds.String': 'String',
  'cds.LargeString': 'LargeString',
  'cds.UUID': 'UUID',
  'cds.Integer': 'Integer',
  'cds.Int16': 'Integer',
  'cds.Int32': 'Integer',
  'cds.UInt8': 'Integer',
  'cds.Integer64': 'Integer64',
  'cds.Int64': 'Integer64',
  'cds.Decimal': 'Decimal',
  'cds.DecimalFloat': 'Decimal',
  'cds.Double': 'Double',
  'cds.Boolean': 'Boolean',
  'cds.Date': 'Date',
  'cds.DateTime': 'DateTime',
  'cds.Timestamp': 'Timestamp'
}

/** Champs gérés par l'aspect managed : copiés sous forme d'aspect, jamais en champs. */
const MANAGED_FIELDS = new Set(['createdAt', 'createdBy', 'modifiedAt', 'modifiedBy'])

async function chooseSource(ctx) {
  const { from } = ctx.opts
  if (from !== undefined) {
    if (!SOURCE_VALUES.includes(from)) {
      throw new CliError(`--from invalide : "${from}" (${SOURCE_VALUES.join(' | ')}).`)
    }
    return from
  }
  if (!ctx.prompter.interactive) return 'manual'
  return ctx.prompter.select('Base de la nouvelle entité :', SOURCES)
}

/** Chaque option ne vaut que pour sa source : pas de saisie ignorée en silence. */
function assertSourceOptions(opts, source) {
  if (opts.basedOn !== undefined && source !== 'db') {
    throw new CliError('--based-on exige --from db.')
  }
  if (opts.odataService !== undefined && source !== 'odata') {
    throw new CliError('--odata-service exige --from odata.')
  }
  if ((opts.entities !== undefined || opts.consumer !== undefined) && source !== 'odata') {
    throw new CliError('--entities et --consumer exigent --from odata.')
  }
}

async function chooseBaseEntity(ctx, entities) {
  const { basedOn } = ctx.opts
  if (basedOn !== undefined) {
    if (!entities.some((entity) => entity.fqn === basedOn)) {
      throw new CliError(`--based-on : entité de base introuvable dans db/ : "${basedOn}".`)
    }
    return basedOn
  }
  if (entities.length === 0) throw new CliError('Aucune entité de base dans db/ à copier.')
  if (!ctx.prompter.interactive) throw new CliError('--based-on est requis avec --from db.')
  const choices = entities.map((entity) => ({ name: entity.fqn, value: entity.fqn }))
  return ctx.prompter.select('Entité de base à copier :', choices)
}

/** Élément CDS → champ au format de la CLI, ou null si non reproductible. */
function fieldOf(name, element, out) {
  if (element.type === 'cds.Association') {
    return { name, type: 'Association', target: element.target, cardinality: 'one', key: false }
  }
  const type = CDS_TO_FIELD[element.type]
  if (!type) {
    out.warn(`${name} ignoré : type ${element.type} non reproductible (ajoute-le avec --fields).`)
    return null
  }
  const field = { name, type }
  if (type === 'String' && element.length !== undefined) field.length = element.length
  if (type === 'Decimal' && element.precision !== undefined) {
    field.precision = element.precision
    field.scale = element.scale ?? 0
  }
  if (element.key) field.key = true
  if (element.notNull) field.required = true
  return field
}

/**
 * Champs et aspects reproduisant une entité de db/. Les collections et les champs calculés ne
 * sont pas copiés (ils se déclarent avec --fields).
 */
function presetFromEntity(csn, fqn, out) {
  const definition = findEntity(csn, fqn)
  let managed = false
  const fields = []
  for (const [name, element] of Object.entries(definition.elements ?? {})) {
    if (MANAGED_FIELDS.has(name)) {
      managed = true
    } else if (element.virtual || element.value) {
      out.warn(`${name} ignoré : champ calculé.`)
    } else if (element.type === 'cds.Composition' || element.is2many) {
      out.warn(`${name} ignoré : collection (ajoute-la avec --fields).`)
    } else {
      const field = fieldOf(name, element, out)
      if (field) fields.push(field)
    }
  }
  return { fields, aspects: managed ? ['managed'] : [] }
}

async function chooseImportedService(ctx, services) {
  const { odataService } = ctx.opts
  if (odataService !== undefined) {
    const service = services.find((entry) => entry.id === odataService)
    if (!service) {
      const known = services.map((entry) => entry.id).join(', ')
      throw new CliError(`--odata-service : service importé inconnu "${odataService}" (${known}).`)
    }
    return service
  }
  if (services.length === 1) return services[0]
  if (!ctx.prompter.interactive) {
    const known = services.map((entry) => entry.id).join(', ')
    throw new CliError(`--odata-service requis : plusieurs services importés (${known}).`)
  }
  const choices = services.map((entry) => ({ name: entry.id, value: entry.id }))
  const id = await ctx.prompter.select('Service OData importé :', choices)
  return services.find((entry) => entry.id === id)
}

/**
 * Entité issue d'un service OData importé : même chaîne que `connect import` (entité distante,
 * classes de domaine / repository / service, exposition dans le service consommateur).
 * Retourne null : le code est déjà généré, la commande ne doit pas le refaire.
 */
async function runFromOData(ctx, rawName) {
  const services = importedServices(ctx.root)
  if (services.length === 0) {
    throw new CliError('Aucun service OData importé : lance d’abord "cdx connect import".')
  }
  const service = await chooseImportedService(ctx, services)
  // l'entité demandée est celle exposée ; --entities (ou la liste interactive) reste prioritaire
  ctx.opts.entities = ctx.opts.entities ?? rawName
  try {
    const consumer = await generateConsumer(ctx, service.id, service.model)
    const mode =
      consumer.crud.length > 0 ? `lecture + ${consumer.crud.join(', ')}` : 'lecture seule'
    ctx.out.success(`${consumer.entities.join(', ')} de ${service.id} → ${consumer.serviceName}`)
    ctx.out.info(`  ${consumer.cdsFile} (${mode})`)
    ctx.writer.printSummary()
  } catch (error) {
    await ctx.writer.rollback()
    throw error
  }
  return null
}

module.exports = {
  SOURCES,
  chooseSource,
  assertSourceOptions,
  chooseBaseEntity,
  presetFromEntity,
  runFromOData
}
