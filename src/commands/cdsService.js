const { CliError } = require('../core/errors')
const { normalize } = require('../core/names')
const { assertIdentifier, parseActions, parseList } = require('../core/validate')
const { compileCds } = require('../core/cdsRunner')
const { loadModel, listEntities } = require('../cds/model')
const { generateFromEntity } = require('./fromEntity')
const { exposeEntity, defaultServicePath } = require('./expose')

// entités du projet uniquement : exclut sap.common.* (node_modules/@sap/cds/common.cds)
const PROJECT_FILE = /^(?:db|srv)[/]/

/** Résout "Products" | "Product" | "training.catalog.Products" vers une entité du modèle. */
function resolveEntity(entities, token) {
  const names = normalize(token.split('.').pop())
  const matches = entities.filter(
    (e) => e.fqn === token || e.name === names.plural || e.name === names.pascal
  )
  if (matches.length === 0) throw new CliError(`Entité introuvable dans le modèle : ${token}`)
  if (matches.length > 1) {
    const list = matches.map((e) => e.fqn).join(', ')
    throw new CliError(`Entité "${token}" ambiguë (${list}) : utilise le nom qualifié.`)
  }
  return matches[0]
}

async function chooseEntities(ctx, entities) {
  const requested = parseList(ctx.opts.entities)
  if (requested.length > 0) return requested.map((token) => resolveEntity(entities, token))
  if (entities.length === 0) throw new CliError('Aucune entité dans le modèle CDS.')
  const choices = entities.map((e) => ({ name: `${e.fqn}   (${e.file})`, value: e.fqn }))
  const picked = await ctx.prompter.checkbox('Entités à exposer dans le service :', choices)
  if (picked.length === 0) throw new CliError('Aucune entité sélectionnée.')
  return picked.map((fqn) => entities.find((e) => e.fqn === fqn))
}

/**
 * `cdx generate cds-service <Nom>` : crée (ou complète) un service CAP et y expose
 * les entités choisies (.cds + handler .js + index.cds).
 */
async function runCdsService(ctx, rawName) {
  const serviceName = assertIdentifier(rawName, 'nom du service')
  const entities = listEntities(await loadModel(ctx.root)).filter((e) =>
    PROJECT_FILE.test(e.file ?? '')
  )
  const chosen = await chooseEntities(ctx, entities)
  const actions = parseActions(ctx.opts.actions)
  const scoped = {
    ...ctx,
    opts: {
      ...ctx.opts,
      service: serviceName,
      servicePath: ctx.opts.servicePath ?? defaultServicePath(serviceName)
    }
  }
  try {
    for (const entity of chosen) {
      const generated = await generateFromEntity(ctx, entity.fqn, {
        actions,
        withTests: ctx.opts.tests !== false
      })
      await exposeEntity(scoped, generated.meta, actions)
    }
    if (!ctx.writer.dryRun) {
      const compiled = compileCds(ctx.root)
      if (!compiled.ok) throw new CliError(`Compilation CDS échouée :\n${compiled.output}`)
    }
  } catch (error) {
    await ctx.writer.rollback()
    throw error
  }
  ctx.out.title(`cdx generate cds-service ${serviceName}`)
  ctx.writer.printSummary()
  ctx.out.success(`Service ${serviceName} : ${chosen.map((e) => e.name).join(', ')}`)
}

module.exports = { runCdsService, resolveEntity, chooseEntities, PROJECT_FILE }
