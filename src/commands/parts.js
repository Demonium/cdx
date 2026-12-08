const { CliError } = require('../core/errors')
const { normalize } = require('../core/names')
const { assertName, assertIdentifier, assertQualified, parseActions } = require('../core/validate')
const { loadModel, listEntities } = require('../cds/model')
const { generateFromEntity } = require('./fromEntity')
const { exposeEntity } = require('./expose')

async function findEntity(ctx, entityName) {
  const { namespace } = ctx.opts
  if (namespace) assertQualified(namespace, '--namespace')
  const csn = await loadModel(ctx.root)
  const matches = listEntities(csn).filter(
    (e) => e.name === entityName && (!namespace || e.namespace === namespace)
  )
  if (matches.length === 0) {
    throw new CliError(
      `Entité "${entityName}" introuvable. Crée-la avec "cdx generate entity" ou "generate feature".`
    )
  }
  if (matches.length === 1) return matches[0].fqn
  const choices = matches.map((e) => ({ name: e.fqn, value: e.fqn }))
  return ctx.prompter.select(`Plusieurs entités "${entityName}" trouvées :`, choices)
}

/** `generate domain|repository|service|handler <Nom>` : génération partielle pour une entité existante. */
async function runPart(ctx, rawName, parts, { expose = false } = {}) {
  const names = normalize(assertName(rawName, 'nom'))
  const entityName = ctx.opts.entity ? assertIdentifier(ctx.opts.entity, '--entity') : names.plural
  const actions = parseActions(ctx.opts.actions)
  const fqn = await findEntity(ctx, entityName)
  try {
    const result = await generateFromEntity(ctx, fqn, { parts, actions })
    if (expose) await exposeEntity(ctx, result.meta, actions)
    ctx.writer.printSummary()
    return result
  } catch (error) {
    await ctx.writer.rollback()
    throw error
  }
}

module.exports = { runPart, findEntity }
