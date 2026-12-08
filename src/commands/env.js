const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('../core/errors')
const { assertCapProject } = require('../core/project')
const { loadModel } = require('../cds/model')
const { runCds } = require('../env/exec')
const { readConfig } = require('../env/config')
const { specFromOptions } = require('../env/fromOptions')
const { runWizard, existingProfiles } = require('../env/wizard')
const { applyEnvironment, META_FILE } = require('../env/apply')
const { discoverRoles } = require('../env/roles')
const { regenerateXsuaa } = require('../env/xsuaa')
const { printMtaSummary } = require('../env/mta/apply')

/** Runtime détecté : Node.js seulement pour le moment (Java refusé proprement). */
function assertNodeRuntime(root) {
  const java = ['pom.xml', 'srv/pom.xml'].some((file) => fs.existsSync(path.join(root, file)))
  if (java) {
    throw new CliError(
      'Runtime CAP Java détecté : non supporté pour le moment (Node.js uniquement).'
    )
  }
}

/** Rôles issus des annotations (@requires / @restrict), lus dans le CSN compilé. */
async function projectRoles(root) {
  try {
    return discoverRoles(await loadModel(root))
  } catch {
    return []
  }
}

function readMeta(root) {
  const file = path.join(root, META_FILE)
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).profiles : {}
}

function reportChecks(ctx, checks) {
  ctx.out.title('Validation')
  checks.forEach((check) => {
    const line = `  ${check.name} : ${check.detail}`
    if (check.ok) ctx.out.success(line)
    else if (check.critical) ctx.out.error(line)
    else ctx.out.warn(line)
  })
}

function printLaunch(ctx, profile) {
  ctx.out.title('Lancement')
  ctx.out.info(`  cds watch --profile ${profile}`)
  ctx.out.info(`  cds run --profile ${profile}`)
  ctx.out.info(`  PowerShell : $Env:CDS_ENV="${profile}"; cds run`)
}

/** `cdx env add` : assistant (ou options) qui configure un profil CAP complet. */
async function runEnvAdd(ctx, deps = {}) {
  assertCapProject(ctx.root)
  assertNodeRuntime(ctx.root)
  const run = deps.run ?? ((args, options) => runCds(ctx.root, args, options))
  let spec = specFromOptions(ctx.root, ctx.opts)
  if (ctx.prompter.interactive) {
    const profiles = existingProfiles(readConfig(ctx.root).peek())
    spec = await runWizard(ctx, spec, { roles: await projectRoles(ctx.root), profiles })
  } else if (!spec.profile.name) {
    throw new CliError('Profil requis en mode non interactif : --profile <nom> (ou --interactive).')
  }
  ctx.out.title('cdx env add')
  const result = await applyEnvironment(ctx, spec, { run })
  if (result.applied) {
    reportChecks(ctx, result.checks)
    ctx.out.success(`Environnement [${spec.profile.name}] appliqué.`)
    printMtaSummary(ctx, spec, result.mta)
    printLaunch(ctx, spec.profile.name)
  }
  return result
}

/** `cdx env list` : profils CAP présents dans la configuration. */
function runEnvList(ctx) {
  assertCapProject(ctx.root)
  assertNodeRuntime(ctx.root)
  const meta = readMeta(ctx.root)
  const known = existingProfiles(readConfig(ctx.root).peek())
  const profiles = [...new Set([...known, ...Object.keys(meta)])].sort()
  ctx.out.title('Profils CAP')
  if (profiles.length === 0) ctx.out.dim('  (aucun)')
  profiles.forEach((name) => {
    const info = meta[name]
    ctx.out.info(`  ${name}${info ? ` — ${info.label} (${info.type})` : ''}`)
  })
  return profiles
}

/** `cdx env xsuaa` : régénère xs-security.json depuis les rôles du modèle. */
function runEnvXsuaa(ctx, deps = {}) {
  assertCapProject(ctx.root)
  assertNodeRuntime(ctx.root)
  const run = deps.run ?? ((args) => runCds(ctx.root, args))
  const changed = regenerateXsuaa(ctx.root, run)
  ctx.out.success(changed ? 'xs-security.json mis à jour.' : 'xs-security.json déjà à jour.')
  return changed
}

module.exports = { runEnvAdd, runEnvList, runEnvXsuaa }
