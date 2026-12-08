const { CliError } = require('../core/errors')
const { parseList } = require('../core/validate')
const { compileCds } = require('../core/cdsRunner')
const { loadModel } = require('../cds/model')
const { CRUD_OPERATIONS } = require('../gen/actions')
const { listServices, chooseService, chooseEntity } = require('./action')
const { generateFromEntity } = require('./fromEntity')
const { exposeEntity } = require('./expose')
const { ensureCrudCapabilities } = require('../gen/srvCds')
const { parseRestrictRules, ensureRestrict } = require('../gen/restrict')
const { ensureXsSecurityRoles } = require('../gen/xsSecurity')

const PARTS = ['domain', 'repository', 'service']

async function chooseMode(ctx) {
  const { default: standard, override } = ctx.opts
  if (standard && override) throw new CliError('--default et --override sont exclusifs.')
  if (standard) return 'default'
  if (override) return 'override'
  const choices = [
    { name: 'default  : CRUD standard de CAP (aucun handler)', value: 'default' },
    { name: 'override : CRUD via service applicatif → domaine → repository', value: 'override' }
  ]
  return ctx.prompter.select('Mode CRUD :', choices)
}

function parseOperations(text) {
  if (!text) return [...CRUD_OPERATIONS]
  const ops = parseList(text)
  const bad = ops.find((op) => !CRUD_OPERATIONS.includes(op))
  if (bad) throw new CliError(`Opération inconnue : "${bad}" (${CRUD_OPERATIONS.join(', ')}).`)
  return ops
}

/**
 * `cdx generate crud --service S --entity E (--default | --override)` :
 * - default  : l'entité est exposée avec le CRUD natif de CAP (READ/CREATE/UPDATE/DELETE) ;
 * - override : handlers CREATE/UPDATE/DELETE → service applicatif → domaine (validate) → repository.
 */
async function runCrud(ctx) {
  const mode = await chooseMode(ctx)
  const operations = parseOperations(ctx.opts.operations)
  const service = await chooseService(ctx, listServices(await loadModel(ctx.root)))
  const exposed = await chooseEntity(ctx, service)
  const scoped = { ...ctx, opts: { ...ctx.opts, service: service.name, serviceFile: service.file } }
  const crud = mode === 'override' ? operations : []
  const rules = parseRestrictRules(ctx.opts.restrict)
  let roles = []
  try {
    const generated = await generateFromEntity(ctx, exposed.target, {
      parts: PARTS,
      crud,
      withTests: ctx.opts.tests !== false
    })
    await exposeEntity(scoped, { ...generated.meta, entityName: exposed.name }, [], crud)
    if (mode === 'default') {
      await ensureCrudCapabilities(ctx.writer, service.file, service.name, exposed.name)
    }
    await ensureRestrict(ctx.writer, service.file, service.name, exposed.name, rules)
    if (ctx.opts.xsSecurity !== false) {
      roles = await ensureXsSecurityRoles(
        ctx.writer,
        rules.flatMap((rule) => rule.roles)
      )
    }
    if (!ctx.writer.dryRun) {
      const compiled = compileCds(ctx.root)
      if (!compiled.ok) throw new CliError(`Compilation CDS échouée :\n${compiled.output}`)
    }
  } catch (error) {
    await ctx.writer.rollback()
    throw error
  }
  ctx.out.title(`cdx generate crud (${mode})`)
  ctx.writer.printSummary()
  const detail = mode === 'override' ? operations.join(', ') : 'CRUD natif de CAP'
  ctx.out.success(`${service.name}.${exposed.name} : ${detail}`)
  if (rules.length > 0) ctx.out.success(`@restrict appliqué (${rules.length} règle(s))`)
  if (roles.length > 0) ctx.out.success(`xs-security.json : rôles ${roles.join(', ')}`)
}

module.exports = { runCrud, parseOperations }
