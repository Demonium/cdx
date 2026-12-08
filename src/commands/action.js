const { CliError } = require('../core/errors')
const { normalize } = require('../core/names')
const { assertIdentifier } = require('../core/validate')
const { compileCds } = require('../core/cdsRunner')
const { loadModel } = require('../cds/model')
const { parseFields, SCALAR_TYPES } = require('../cds/fieldSpec')
const { generateFromEntity } = require('./fromEntity')
const { exposeEntity } = require('./expose')
const { parseRoles, ensureActionRestrict } = require('../gen/restrict')
const { ensureXsSecurityRoles } = require('../gen/xsSecurity')
const { chooseReturns, ensureExposed } = require('./returns')

const SRV_FILE = /^srv[/]/
const posix = (file) => file.split('\\').join('/')

function targetOf(definition) {
  const from = definition.projection?.from ?? definition.query?.SELECT?.from
  return from?.ref?.[0]
}

/** Services du projet (srv/) avec leur fichier .cds et leurs entités exposées. */
function listServices(csn) {
  const definitions = csn.definitions ?? {}
  return Object.entries(definitions)
    .filter(([, d]) => d.kind === 'service' && SRV_FILE.test(posix(d.$location?.file ?? '')))
    .map(([name, d]) => ({
      name,
      file: posix(d.$location.file),
      entities: Object.entries(definitions)
        .filter(([n, e]) => n.startsWith(`${name}.`) && e.kind === 'entity' && targetOf(e))
        .map(([n, e]) => ({ name: n.slice(name.length + 1), target: targetOf(e) }))
    }))
}

async function chooseService(ctx, services) {
  if (services.length === 0) {
    throw new CliError('Aucun service dans srv/. Crée-en un avec "cdx g cds-service".')
  }
  const wanted = ctx.opts.service
  if (wanted) {
    const found = services.find((s) => s.name === wanted)
    if (!found) {
      const list = services.map((s) => s.name).join(', ')
      throw new CliError(`Service "${wanted}" introuvable (${list}).`)
    }
    return found
  }
  if (services.length === 1) return services[0]
  const choices = services.map((s) => ({ name: `${s.name}   (${s.file})`, value: s.name }))
  const name = await ctx.prompter.select('Service cible :', choices)
  return services.find((s) => s.name === name)
}

async function chooseEntity(ctx, service) {
  if (service.entities.length === 0) throw new CliError(`${service.name} n’expose aucune entité.`)
  const wanted = ctx.opts.entity
  if (wanted) {
    const names = normalize(wanted)
    const found = service.entities.find(
      (e) => e.name === wanted || e.name === names.plural || e.name === names.pascal
    )
    if (!found) {
      const list = service.entities.map((e) => e.name).join(', ')
      throw new CliError(`"${wanted}" n’est pas exposée par ${service.name} (${list}).`)
    }
    return found
  }
  if (service.entities.length === 1) return service.entities[0]
  const name = await ctx.prompter.select(
    'Entité cible :',
    service.entities.map((e) => ({ name: `${e.name}   (${e.target})`, value: e.name }))
  )
  return service.entities.find((e) => e.name === name)
}

/** `--params "quantity:Integer,reason:String(100)"` : paramètres scalaires de l'action. */
function parseParams(text) {
  if (!text) return []
  const params = parseFields(text)
  const bad = params.find((p) => !SCALAR_TYPES.includes(p.type))
  if (bad) throw new CliError(`Paramètre "${bad.name}" : seuls les types scalaires sont supportés.`)
  return params
}

/**
 * `cdx generate action <nom> --service S --entity E [--params …] [--returns <Entité|none>]` :
 * ajoute l'action à un service et à une entité précis (.cds, handler .js) et génère le code
 * côté src (domaine, service applicatif, tests unitaires).
 */
async function runAction(ctx, rawName) {
  const name = assertIdentifier(rawName, 'action')
  const params = parseParams(ctx.opts.params)
  const csn = await loadModel(ctx.root)
  const service = await chooseService(ctx, listServices(csn))
  const exposed = await chooseEntity(ctx, service)
  const target = await chooseReturns(ctx, csn, service, exposed)
  const spec = { name, params, returns: target ? target.name : false }
  const restricted = ctx.opts.restrict !== undefined
  const roles = restricted ? parseRoles(ctx.opts.restrict) : []
  let created = []
  const scoped = { ...ctx, opts: { ...ctx.opts, service: service.name, serviceFile: service.file } }
  try {
    await ensureExposed(ctx.writer, service, target)
    const generated = await generateFromEntity(ctx, exposed.target, {
      parts: ['domain', 'repository', 'service'],
      actions: [spec],
      withTests: ctx.opts.tests !== false
    })
    await exposeEntity(scoped, { ...generated.meta, entityName: exposed.name }, [spec])
    if (restricted) {
      await ensureActionRestrict(ctx.writer, service.file, service.name, exposed.name, name, roles)
      if (ctx.opts.xsSecurity !== false) created = await ensureXsSecurityRoles(ctx.writer, roles)
    }
    if (!ctx.writer.dryRun) {
      const compiled = compileCds(ctx.root)
      if (!compiled.ok) throw new CliError(`Compilation CDS échouée :\n${compiled.output}`)
    }
  } catch (error) {
    await ctx.writer.rollback()
    throw error
  }
  ctx.out.title(`cdx generate action ${name}`)
  ctx.writer.printSummary()
  ctx.out.success(`Action ${name} ajoutée à ${service.name}.${exposed.name}`)
  if (restricted) ctx.out.success(`@requires ${roles.join(', ')} sur ${name}`)
  if (created.length > 0) ctx.out.success(`xs-security.json : rôles ${created.join(', ')}`)
}

module.exports = { runAction, listServices, chooseService, chooseEntity, parseParams }
