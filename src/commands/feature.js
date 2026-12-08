const { CliError } = require('../core/errors')
const { normalize } = require('../core/names')
const { assertName, assertIdentifier, assertQualified, parseActions } = require('../core/validate')
const { compileCds } = require('../core/cdsRunner')
const { loadModel, listEntities } = require('../cds/model')
const { runEntity } = require('./entity')
const { generateFromEntity } = require('./fromEntity')
const { exposeEntity } = require('./expose')

const DEFAULT_FIELDS =
  'code:String(30):required,name:String(100):required,price:Decimal(9,2):required,stock:Integer:default=0,active:Boolean:default=true'

async function locateEntity(ctx, entityName) {
  const { namespace } = ctx.opts
  if (namespace) assertQualified(namespace, '--namespace')
  const csn = await loadModel(ctx.root)
  const matches = listEntities(csn).filter(
    (e) => e.name === entityName && (!namespace || e.namespace === namespace)
  )
  if (matches.length <= 1) return matches[0]?.fqn
  const choices = matches.map((e) => ({ name: e.fqn, value: e.fqn }))
  return ctx.prompter.select(`Plusieurs entités "${entityName}" trouvées :`, choices)
}

async function createMissingEntity(ctx, rawName, entityName) {
  const expected = ctx.opts.namespace ? `${ctx.opts.namespace}.${entityName}` : entityName
  ctx.out.warn(`L’entité ${expected} n’existe pas.`)
  if (!(await ctx.prompter.confirm('Voulez-vous la créer maintenant ?', false))) {
    throw new CliError(
      `Entité ${expected} introuvable (utilise --yes ou crée-la avec "generate entity").`
    )
  }
  return runEntity(ctx, rawName, {
    entityName,
    defaultFields: DEFAULT_FIELDS,
    defaultAspects: ['cuid', 'managed']
  })
}

async function generateAndExpose(ctx, fqn, actions) {
  const { meta } = await generateFromEntity(ctx, fqn, { actions })
  const service = await exposeEntity(ctx, meta, actions)
  if (!ctx.writer.dryRun) {
    const compiled = compileCds(ctx.root)
    if (!compiled.ok)
      throw new CliError(`Compilation CDS échouée après génération :\n${compiled.output}`)
  }
  return { meta, service }
}

/** `cdx generate feature <Nom>` : entité → classes → service CAP → handler → tests. */
async function runFeature(ctx, rawName) {
  const names = normalize(assertName(rawName, 'nom'))
  const entityName = ctx.opts.entity ? assertIdentifier(ctx.opts.entity, '--entity') : names.plural
  const actions = parseActions(ctx.opts.actions)
  let fqn = await locateEntity(ctx, entityName)
  if (!fqn) {
    const created = await createMissingEntity(ctx, rawName, entityName)
    if (!created) {
      ctx.out.warn('Entité non créée : génération de la feature interrompue.')
      return null
    }
    fqn = created.fqn
  }
  try {
    const result = await generateAndExpose(ctx, fqn, actions)
    ctx.out.title(`cdx generate feature ${rawName}`)
    ctx.writer.printSummary()
    return result
  } catch (error) {
    await ctx.writer.rollback()
    throw error
  }
}

/**
 * Après création d'une entité : classes (+ test de données), et exposition dans le service
 * nommé par --service si fourni (sinon aucun service : voir "generate cds-service").
 */
async function runCodegenAndExpose(ctx, fqn) {
  try {
    const result = ctx.opts.service
      ? await generateAndExpose(ctx, fqn, [])
      : await generateFromEntity(ctx, fqn, { withTests: ctx.opts.tests !== false })
    ctx.writer.printSummary()
    return result
  } catch (error) {
    await ctx.writer.rollback()
    throw error
  }
}

module.exports = { runCodegenAndExpose, runFeature, DEFAULT_FIELDS }
