const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('../../core/errors')
const { assertCapProject } = require('../../core/project')
const { readManifest, saveManifest, forgetEnvironment } = require('../../gen/manifest')
const { planMta, printMtaPlan, applyMta, printMtaSummary } = require('./apply')

async function recorded(ctx, profile) {
  assertCapProject(ctx.root)
  const manifest = await readManifest(ctx.root)
  const entry = manifest.environments?.[profile]
  if (!entry) {
    throw new CliError(
      `Environnement "${profile}" inconnu du manifeste (add environment ${profile}).`
    )
  }
  return { manifest, entry }
}

/** Reconstitue la spécification minimale enregistrée à la création de l'environnement. */
function specFromInputs(profile, inputs) {
  return {
    profile: { name: profile, type: inputs.type },
    database: { kind: inputs.database },
    auth: { kind: inputs.auth, xsuaa: { plan: inputs.xsuaaPlan ?? undefined } }
  }
}

function optionsFromEntry(entry) {
  const stored = entry.inputs.options ?? {}
  return {
    file: entry.mtaext,
    skip: false,
    createMta: false,
    memory: stored.memory,
    disk: stored.disk,
    instances: stored.instances,
    routes: stored.routes ?? [],
    params: stored.params ?? {},
    btpServices: stored.btpServices ?? []
  }
}

/**
 * `cdx sync environment <profil>` : réaligne le .mtaext sur mta.yaml (nouveaux modules ou
 * ressources) sans toucher aux surcharges existantes. `--check` : code ≠ 0 si désynchronisé.
 */
async function syncEnvironment(ctx, profile) {
  const { entry } = await recorded(ctx, profile)
  const spec = specFromInputs(profile, entry.inputs)
  const options = optionsFromEntry(entry)
  const plan = await planMta(ctx, spec, options)
  if (plan.status === 'no-base') throw new CliError('mta.yaml absent : rien à synchroniser.')
  printMtaPlan(ctx, plan, options)
  const changed = plan.before !== plan.built.text
  if (ctx.opts.check) {
    if (changed) throw new CliError(`${plan.file} est désynchronisé de mta.yaml.`)
    ctx.out.success(`${plan.file} à jour.`)
    return { changed: false }
  }
  if (ctx.writer.dryRun) return { changed }
  if (changed) await applyMta(ctx, spec, plan)
  else ctx.out.success(`${plan.file} déjà à jour.`)
  printMtaSummary(ctx, spec, plan)
  return { changed }
}

/** `cdx remove environment <profil>` : retire le .mtaext (sauvegarde .bak) et son entrée. */
async function removeEnvironment(ctx, profile) {
  const { manifest, entry } = await recorded(ctx, profile)
  const file = path.join(ctx.root, entry.mtaext)
  ctx.out.title(`Retrait de l'environnement ${profile}`)
  ctx.out.info(`  - ${entry.mtaext}`)
  if (ctx.writer.dryRun) return { removed: false }
  if (fs.existsSync(file)) {
    fs.copyFileSync(file, `${file}.bak`)
    fs.rmSync(file)
  }
  await saveManifest(ctx.writer, forgetEnvironment(manifest, profile))
  ctx.out.success(`Environnement ${profile} retiré (sauvegarde ${entry.mtaext}.bak).`)
  ctx.out.dim('  La configuration du profil CAP (package.json / .cdsrc.json) n’est pas modifiée.')
  return { removed: true }
}

module.exports = { syncEnvironment, removeEnvironment, specFromInputs }
