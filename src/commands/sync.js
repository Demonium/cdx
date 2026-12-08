const { CliError } = require('../core/errors')
const { assertQualified } = require('../core/validate')
const { compileCds, runNpmScript } = require('../core/cdsRunner')
const { loadModel } = require('../cds/model')
const { normalizeEntity } = require('../cds/normalize')
const { buildMeta } = require('../gen/entityMeta')
const { readManifest, saveManifest, recordEntity } = require('../gen/manifest')
const { writeGeneratedFiles, pathsFor, withRemote } = require('../gen/generate')
const { writeSharedGenerated } = require('../gen/scaffold')
const { layoutOf } = require('../gen/layout')
const { refreshTypes } = require('../gen/typer')
const { writeDataCsv } = require('../gen/dataCsv')
const { diffMetadata, findReferences, breakingFields, printDiff } = require('./syncReport')

async function previousMetadata(writer, meta, layout) {
  const text = await writer.read(pathsFor(meta, layout).metadata)
  return text ? JSON.parse(text) : null
}

/** Analyse d'impact : refuse la synchronisation tant que du code utilise un champ cassé. */
function assertNoBreakingUse(ctx, fqn, diff) {
  const fields = breakingFields(diff)
  const references = findReferences(ctx.root, fields)
  if (references.length === 0 || ctx.opts.acceptBreaking) return
  ctx.out.warn('Des champs supprimés ou modifiés restent utilisés par du code personnalisé :')
  references.forEach((r) => ctx.out.info(`  ${r.file}:${r.line}  (${r.field})`))
  throw new CliError(
    `Synchronisation de ${fqn} arrêtée. Corrige les références ou utilise --accept-breaking.`
  )
}

async function syncOne(ctx, csn, fqn) {
  const entry = ctx.manifest.entities[fqn]
  if (!entry) throw new CliError(`Entité non enregistrée dans le manifeste : ${fqn}`)
  if (!csn.definitions?.[fqn]) {
    throw new CliError(
      `${fqn} a disparu du modèle CDS (supprimée, renommée ou déplacée de namespace).`
    )
  }
  const meta = withRemote(
    buildMeta(normalizeEntity(csn, fqn), {
      numericStrategy: ctx.numericStrategy,
      lang: ctx.manifest.language ?? 'js'
    }),
    ctx.manifest
  )
  const layout = layoutOf(ctx.manifest)
  const diff = diffMetadata(await previousMetadata(ctx.writer, meta, layout), meta.metadata)
  const before = ctx.writer.results.length
  const generatedFiles = await writeGeneratedFiles(ctx.writer, meta, layout, entry.components)
  const dataFile = meta.remote ? null : await writeDataCsv(ctx.writer, meta)
  const stale = entry.modelHash !== meta.hash
  const changed = ctx.writer.results
    .slice(before)
    .filter((r) => ['created', 'updated'].includes(r.status))
  if (stale || changed.length > 0) {
    printDiff(
      ctx.out,
      fqn,
      diff,
      changed.map((r) => r.path)
    )
    assertNoBreakingUse(ctx, fqn, diff)
  }
  recordEntity(ctx.manifest, meta, {
    generatedFiles,
    customFiles: dataFile ? [dataFile] : [],
    components: []
  })
  return stale || changed.length > 0
}

function validateAfterWrite(ctx) {
  const compiled = compileCds(ctx.root)
  if (!compiled.ok) throw new CliError(`Compilation CDS échouée :\n${compiled.output}`)
  if (ctx.opts.tests) {
    const tests = runNpmScript(ctx.root, 'test')
    if (!tests.ok) throw new CliError(`Tests en échec après synchronisation :\n${tests.output}`)
  }
}

/** Synchronise les entités `fqns` (toutes celles du manifeste si vide). Retourne true si désynchronisé. */
async function syncEntities(ctx, fqns) {
  ctx.manifest = await readManifest(ctx.root)
  const targets = fqns.length > 0 ? fqns : Object.keys(ctx.manifest.entities)
  const csn = await loadModel(ctx.root, { imported: true })
  let outOfSync = false
  try {
    for (const fqn of targets) outOfSync = (await syncOne(ctx, csn, fqn)) || outOfSync
    await writeSharedGenerated(ctx.writer, ctx.manifest)
    outOfSync = outOfSync || ctx.writer.hasChanges()
    if (!ctx.writer.dryRun && outOfSync) {
      if (ctx.manifest.language === 'ts') refreshTypes(ctx.root, ctx.out)
      validateAfterWrite(ctx)
    }
    await saveManifest(ctx.writer, ctx.manifest)
  } catch (error) {
    await ctx.writer.rollback()
    throw error
  }
  return outOfSync
}

async function runSync(ctx, scope, fqn) {
  if (fqn) assertQualified(fqn, 'entité')
  const outOfSync = await syncEntities(ctx, scope === 'entity' ? [fqn] : [])
  const check = Boolean(ctx.opts.check)
  if (check && outOfSync) {
    throw new CliError('Code généré désynchronisé du modèle CDS — lance "cdx sync all".')
  }
  if (check) ctx.out.success('Code généré synchronisé avec le modèle CDS.')
  else if (ctx.writer.dryRun) ctx.out.warn('Mode --dry-run : aucun fichier écrit.')
  else ctx.out.success(outOfSync ? 'Synchronisation terminée.' : 'Déjà synchronisé.')
  return outOfSync
}

module.exports = { runSync, syncEntities }
