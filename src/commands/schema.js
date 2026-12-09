const fs = require('node:fs')
const { CliError } = require('../core/errors')
const { assertCapProject } = require('../core/project')
const { resolveInProject } = require('../core/paths')
const { compileCds } = require('../core/cdsRunner')
const { discoverSchemas, groupByNamespace } = require('../cds/discover')
const { readManifest, saveManifest, recordSchema } = require('../gen/manifest')
const { ensureIndexChain } = require('../gen/indexChain')
const { ensureIndexUsing } = require('../gen/srvCds')
const { planSchema } = require('../schema/plan')

const NEW_NAMESPACE = '__new__'
const NO_NAMESPACE = '__none__'

/** Instantané en lecture seule du projet pour le planificateur (chemins confinés au projet). */
function snapshotOf(root) {
  return {
    read(relative) {
      const absolute = resolveInProject(root, relative)
      return fs.existsSync(absolute) ? fs.readFileSync(absolute, 'utf8') : null
    }
  }
}

async function askNamespace(ctx) {
  const groups = groupByNamespace(discoverSchemas(ctx.root))
  if (groups.length === 0) {
    const answer = await ctx.prompter.input('Namespace (vide = aucun) :', '')
    return answer.trim() || undefined
  }
  const choices = [
    ...groups.map((g) => ({ name: `${g.namespace}   ${g.files.join(', ')}`, value: g.namespace })),
    { name: 'Nouveau namespace…', value: NEW_NAMESPACE },
    { name: 'Aucun namespace', value: NO_NAMESPACE }
  ]
  const picked = await ctx.prompter.select('Sélectionne le namespace :', choices)
  if (picked === NO_NAMESPACE) return undefined
  if (picked === NEW_NAMESPACE) return (await ctx.prompter.input('Nouveau namespace :')).trim()
  return picked
}

/** Options CLI + questionnaire (si interactif) → AddSchemaOptions typées. */
async function gatherOptions(ctx, name) {
  const { opts } = ctx
  const options = {
    cwd: ctx.root,
    name,
    file: opts.file,
    namespace: opts.namespace,
    withCommonAspects: opts.withCommonAspects,
    index: opts.index,
    updateIndex: opts.updateIndex !== false,
    force: Boolean(opts.force),
    dryRun: Boolean(ctx.writer.dryRun)
  }
  if (!ctx.prompter.interactive) return options
  if (!options.file && !name) options.name = await ctx.prompter.input('Nom du schéma :', 'schema')
  if (!options.namespace) options.namespace = await askNamespace(ctx)
  if (options.withCommonAspects === undefined) {
    options.withCommonAspects = await ctx.prompter.confirm('Importer cuid et managed ?', true)
  }
  return options
}

function assertNoErrors(plan) {
  const error = plan.diagnostics.find((d) => d.level === 'error')
  if (error) throw new CliError(`${error.message} (${error.code})`)
}

function printPlan(ctx, plan) {
  const { out } = ctx
  out.info(`Fichier : ${plan.schemaFile}`)
  out.info(`Namespace : ${plan.namespace || '(aucun)'}`)
  const [schemaOp] = plan.operations
  if (schemaOp?.kind === 'create') {
    schemaOp.content
      .trimEnd()
      .split('\n')
      .forEach((line) => out.added(`+ ${line}`))
  } else if (schemaOp?.kind === 'update') {
    out.info('Fichier existant complété de façon additive (jamais réécrit).')
  } else if (schemaOp?.kind === 'unchanged') out.info('Fichier existant déjà conforme.')
  if (plan.index.file) out.info(`Index : ${plan.index.file} (${plan.index.kind})`)
  plan.diagnostics.filter((d) => d.level === 'warning').forEach((d) => out.warn(d.message))
}

async function applyPlan(ctx, plan) {
  const { writer } = ctx
  const [schemaOp] = plan.operations
  if (schemaOp.kind !== 'unchanged') {
    await writer.write(schemaOp.path, schemaOp.content, {
      mode: schemaOp.kind === 'create' ? 'create' : 'edit'
    })
  }
  if (!plan.index.file) return
  if (plan.index.chain) await ensureIndexChain(writer, plan.schemaFile, 'db')
  else await ensureIndexUsing(writer, plan.schemaFile, plan.index.file)
}

async function validate(ctx) {
  const result = compileCds(ctx.root)
  if (result.ok) return
  await ctx.writer.rollback()
  throw new CliError(`Compilation CDS échouée — état initial restauré.\n${result.output}`)
}

async function recordInManifest(ctx, plan) {
  const manifest = await readManifest(ctx.root)
  const [schemaOp] = plan.operations
  const known = manifest.schemas?.[plan.schemaFile]
  recordSchema(manifest, plan.schemaFile, {
    namespace: plan.namespace,
    status: known?.status ?? (schemaOp.kind === 'create' ? 'managed' : 'custom'),
    index: plan.indexFile
  })
  await saveManifest(ctx.writer, manifest)
}

/** Résultat stable (JSON) : chemins relatifs, clés ordonnées, aucun horodatage. */
function toResult(plan, { dryRun, compiled }) {
  return {
    schemaFile: plan.schemaFile,
    namespace: plan.namespace ?? null,
    indexFile: plan.indexFile ?? null,
    dryRun,
    compiled,
    operations: plan.operations.map(({ path, kind }) => ({ path, action: kind })),
    diagnostics: plan.diagnostics
  }
}

function printSummary(ctx, plan) {
  const { out } = ctx
  const [schemaOp] = plan.operations
  const verb = { create: 'créé', update: 'complété', unchanged: 'déjà à jour' }[schemaOp.kind]
  out.success(`Schéma ${verb} : ${plan.schemaFile}`)
  if (plan.namespace) out.success(`Namespace : ${plan.namespace}`)
  if (plan.index.file) out.success(`Index : ${plan.index.file}`)
  out.success('Compilation CDS réussie')
}

async function execute(ctx, name) {
  assertCapProject(ctx.root)
  const options = await gatherOptions(ctx, name)
  const plan = planSchema(options, snapshotOf(ctx.root))
  assertNoErrors(plan)
  printPlan(ctx, plan)
  if (options.dryRun) {
    ctx.out.warn('Mode --dry-run : aucune modification écrite.')
    return toResult(plan, { dryRun: true, compiled: null })
  }
  if (!(await ctx.prompter.confirm('Appliquer cette modification ?', true))) {
    throw new CliError('Opération annulée : rien n’a été modifié.')
  }
  await applyPlan(ctx, plan)
  await validate(ctx)
  await recordInManifest(ctx, plan)
  printSummary(ctx, plan)
  return toResult(plan, { dryRun: false, compiled: true })
}

/**
 * `cdx connect db [nom]` : crée (ou complète sans jamais l'écraser) un schéma CDS sous
 * `db/`, branche l'index si besoin, valide par compilation et enregistre le schéma au manifeste.
 * Avec `--json`, seul un JSON stable est écrit sur la sortie standard.
 */
async function runAddSchema(ctx, name) {
  if (!ctx.opts.json) return execute(ctx, name)
  try {
    const result = await ctx.out.silently(() => execute(ctx, name))
    ctx.out.raw(JSON.stringify(result, null, 2))
    return result
  } catch (error) {
    if (!(error instanceof CliError)) throw error
    process.exitCode = error.exitCode
    ctx.out.raw(JSON.stringify({ error: error.message, diagnostics: [] }, null, 2))
    return null
  }
}

module.exports = { runAddSchema }
