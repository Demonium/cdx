const { assertQualified } = require('../core/validate')
const { loadModel } = require('../cds/model')
const { normalizeEntity } = require('../cds/normalize')
const { readManifest, saveManifest } = require('../gen/manifest')
const { generateEntity } = require('../gen/generate')

const DEFAULT_PARTS = ['domain', 'repository', 'service']

/** Parties demandées via --repository / --application-service / --handler / --tests (défaut : tout). */
function partsFromOptions(opts) {
  const parts = []
  if (opts.repository) parts.push('repository')
  if (opts.applicationService || opts.handler) parts.push('service')
  if (opts.domain) parts.push('domain')
  return parts.length > 0 ? parts : DEFAULT_PARTS
}

/** Génère classes générées + personnalisables à partir d'une entité CDS (source de vérité). */
async function generateFromEntity(
  ctx,
  fqn,
  { parts = DEFAULT_PARTS, actions = [], crud = [], withTests } = {}
) {
  assertQualified(fqn, 'entité')
  const csn = await loadModel(ctx.root)
  const normalized = normalizeEntity(csn, fqn)
  ctx.manifest = ctx.manifest ?? (await readManifest(ctx.root))
  const result = await generateEntity(ctx, normalized, {
    parts,
    actions,
    crud,
    withTests: withTests ?? ctx.opts.tests !== false
  })
  await saveManifest(ctx.writer, ctx.manifest)
  return result
}

async function runFromEntity(ctx, fqn) {
  const result = await generateFromEntity(ctx, fqn, {
    parts: partsFromOptions(ctx.opts),
    withTests: ctx.opts.tests !== false
  })
  ctx.out.title(`cdx generate from-entity ${fqn}`)
  ctx.writer.printSummary()
  return result
}

module.exports = { generateFromEntity, runFromEntity, partsFromOptions, DEFAULT_PARTS }
