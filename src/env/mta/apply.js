const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('../../core/errors')
const { renderDiff } = require('../../core/diff')
const { readManifest, saveManifest, recordEnvironment } = require('../../gen/manifest')
const { writeAtomic } = require('../xsuaa')
const { readBaseMta } = require('./base')
const { resolveMtaextFile } = require('./convention')
const { buildExtension } = require('./extension')
const { validateExtension } = require('./check')

const readIfExists = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null)

/** `cds add mta` (capacité officielle) si mta.yaml manque et que l'utilisateur le demande. */
async function mtaBootstrapCommands(ctx, options) {
  if (options.skip || readBaseMta(ctx.root)) return []
  const asked =
    options.createMta ||
    (ctx.prompter.interactive &&
      (await ctx.prompter.confirm('mta.yaml absent : le créer avec "cds add mta" ?', true)))
  return asked ? [['add', 'mta']] : []
}

/**
 * Prépare l'extension d'un profil (lecture seule).
 * status : skipped | no-base | ready.
 */
async function planMta(ctx, spec, options) {
  if (options.skip) return { status: 'skipped' }
  const base = readBaseMta(ctx.root)
  if (!base) return { status: 'no-base' }
  const manifest = await readManifest(ctx.root)
  const file = resolveMtaextFile(spec.profile, {
    file: options.file,
    recorded: manifest.environments?.[spec.profile.name]?.mtaext,
    pattern: options.pattern ?? manifest.mtaextPattern
  })
  const before = readIfExists(path.join(ctx.root, file))
  const built = buildExtension({ base, spec, options, existing: before })
  return { status: 'ready', base, file, before, built, options, manifest }
}

function printMtaPlan(ctx, plan, options, { bootstrapping = false } = {}) {
  const { out } = ctx
  if (plan.status === 'skipped') return out.dim('Extension MTA désactivée (--no-mtaext).')
  if (plan.status === 'no-base' && bootstrapping) {
    return out.dim('Extension MTA : sera générée après "cds add mta".')
  }
  if (plan.status === 'no-base') {
    return out.warn(
      options.file
        ? 'mta.yaml absent : .mtaext non créé (relance avec --create-mta ou lance "cds add mta").'
        : '.mtaext non créé : mta.yaml absent (--create-mta ou "cds add mta"), environnement incomplet.'
    )
  }
  out.title(`Extension MTA : ${plan.file}`)
  if (plan.before === plan.built.text) out.dim('  (déjà à jour)')
  renderDiff(plan.before ?? '', plan.built.text).forEach((entry) =>
    entry.startsWith('+')
      ? out.added(entry)
      : entry.startsWith('-')
        ? out.removed(entry)
        : out.dim(entry)
  )
  plan.built.warnings.forEach((warning) => out.warn(warning))
}

function storedInputs(spec, options) {
  const { memory, disk, instances, routes, params, btpServices } = options
  return {
    type: spec.profile.type,
    database: spec.database.kind,
    auth: spec.auth.kind,
    xsuaaPlan: spec.auth.xsuaa?.plan ?? null,
    options: { memory, disk, instances, routes, params, btpServices }
  }
}

/** Écrit le .mtaext (atomique), le valide, l'enregistre au manifeste. Lève une CliError sinon. */
async function applyMta(ctx, spec, plan) {
  if (plan.status !== 'ready') return null
  const target = path.join(ctx.root, plan.file)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  writeAtomic(target, plan.built.text)
  const problems = validateExtension(ctx.root, plan.file, plan.base)
  if (problems.length > 0) {
    throw new CliError(`${plan.file} invalide :\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  }
  const { manifest, built } = plan
  if (plan.options.pattern) manifest.mtaextPattern = plan.options.pattern
  recordEnvironment(manifest, spec.profile.name, {
    mtaext: plan.file,
    id: built.id,
    extends: plan.base.id,
    modules: built.modules,
    resources: built.resources,
    services: built.services,
    inputs: storedInputs(spec, plan.options)
  })
  await saveManifest(ctx.writer, manifest)
  return plan
}

/** Commandes exactes de build et de déploiement utilisant ce .mtaext. */
function deployCommands(plan) {
  const mtar = `mta_archives/${plan.base.id}_${plan.base.version}.mtar`
  return {
    build: `mbt build -e ${plan.file}`,
    deploy: `cf deploy ${mtar} -e ${plan.file}`
  }
}

function printMtaSummary(ctx, spec, plan) {
  if (plan?.status !== 'ready') return
  const { out } = ctx
  const list = (items) => (items.length > 0 ? items.join(', ') : '(aucun)')
  const commands = deployCommands(plan)
  out.title('Environnement')
  out.info(`  Profil CAP        : ${spec.profile.name}`)
  out.info(`  Extension MTA     : ${plan.file}`)
  out.info(`  Modules surchargés    : ${list(plan.built.modules)}`)
  out.info(`  Ressources surchargées: ${list(plan.built.resources)}`)
  out.info(`  Services BTP attendus : ${list(plan.built.services)}`)
  out.info(`  Build             : ${commands.build}`)
  out.info(`  Déploiement       : ${commands.deploy}`)
}

module.exports = {
  mtaBootstrapCommands,
  planMta,
  printMtaPlan,
  applyMta,
  printMtaSummary,
  deployCommands
}
