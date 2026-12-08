const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('../core/errors')
const { renderDiff } = require('../core/diff')
const { assertValidSpec } = require('./environmentSpec')
const { buildCommands, buildPatches, formatCommand, shadowAuthPath } = require('./plan')
const { readConfig, classifyPatches, applyPatches, serialize, getAt } = require('./config')
const { redactValue, redactText, specSecrets } = require('./redact')
const { snapshotProject, restoreProject } = require('./snapshot')
const { setTenantMode, regenerateXsuaa } = require('./xsuaa')
const { verifyEnvironment } = require('./verify')
const { parseMtaOptions } = require('./mta/options')
const { mtaBootstrapCommands, planMta, printMtaPlan, applyMta } = require('./mta/apply')

const META_FILE = '.cdx/environments.json'

/** `--for` est-il pris en charge par la version locale de `cds add` ? (lu dans l'aide) */
function supportsFor(run) {
  const help = run(['add', '--help'])
  return help.ok && /--for\b/.test(help.stdout)
}

function detectIndent(text) {
  const match = text.match(/^([ \t]+)\S/m)
  return match ? match[1] : '  '
}

function writeConfig(root, config) {
  const absolute = path.join(root, config.file)
  const indent = detectIndent(fs.readFileSync(absolute, 'utf8'))
  const next = JSON.stringify(config.doc, null, indent).concat('\n')
  const temporary = `${absolute}.${process.pid}.tmp`
  fs.writeFileSync(temporary, next, 'utf8')
  fs.renameSync(temporary, absolute)
}

/** Conflits : patchs divergents + auth déjà définie pour ce profil à l'autre emplacement. */
function findConflicts(cdsRoot, spec, classified) {
  const conflicts = classified
    .filter((patch) => patch.status === 'conflict')
    .map((patch) => patch.path.join('.'))
  const hasLocalAuth = classified.some((patch) => patch.path[1] === 'auth')
  const shadow = shadowAuthPath(spec)
  if (hasLocalAuth && getAt(cdsRoot, shadow) !== undefined) conflicts.push(shadow.join('.'))
  return conflicts
}

function redactedDoc(doc) {
  return JSON.stringify(redactValue(doc), null, 2).split('\n').join('\n')
}

function printPlan(ctx, { spec, commands, classified, config, warnings, conflicts }) {
  const { out } = ctx
  out.title(`Profil [${spec.profile.name}] — ${spec.profile.label} (${spec.profile.type})`)
  out.title('Commandes cds qui seront exécutées')
  if (commands.length === 0) out.dim('  (aucune)')
  commands.forEach((args) => out.info(`  ${formatCommand(args)}`))
  const preview = JSON.parse(JSON.stringify(config.doc))
  if (classified.some((patch) => patch.status !== 'unchanged')) {
    applyPatches(getRoot(preview, config), classified, { overwrite: true })
  }
  out.title(`Fichier concerné : ${config.file}`)
  renderDiff(redactedDoc(config.doc), redactedDoc(preview)).forEach((entry) =>
    entry.startsWith('+')
      ? out.added(entry)
      : entry.startsWith('-')
        ? out.removed(entry)
        : out.dim(entry)
  )
  warnings.forEach((warning) => out.warn(warning))
  conflicts.forEach((conflict) => out.warn(`Conflit avec la configuration existante : ${conflict}`))
}

const getRoot = (doc, config) => (config.file === '.cdsrc.json' ? doc : (doc.cds ??= {}))

function saveMetadata(root, spec) {
  const file = path.join(root, META_FILE)
  const existing = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8'))
    : { profiles: {} }
  existing.profiles[spec.profile.name] = {
    label: spec.profile.label,
    type: spec.profile.type,
    description: spec.profile.description
  }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(existing, null, 2)}\n`, 'utf8')
}

function runCommands(ctx, commands, run, secrets) {
  for (const args of commands) {
    ctx.out.info(`→ ${formatCommand(args)}`)
    const result = run(args)
    if (!result.ok) {
      const detail = redactText(result.stderr || result.stdout, secrets).trim()
      throw new CliError(`Commande échouée : ${formatCommand(args)}\n${detail}`)
    }
  }
}

function applyConfig(ctx, spec, overwrite, textBefore) {
  const config = readConfig(ctx.root)
  const cdsRoot = config.cdsRoot()
  const classified = classifyPatches(cdsRoot, buildPatches(spec))
  const conflicts = findConflicts(cdsRoot, spec, classified)
  if (conflicts.length > 0 && !overwrite) {
    throw new CliError(`Conflits non confirmés : ${conflicts.join(', ')}`)
  }
  applyPatches(cdsRoot, classified, { overwrite })
  const touched = fs.readFileSync(path.join(ctx.root, config.file), 'utf8') !== textBefore
  // cds add réécrit le fichier à sa façon : on normalise pour que deux passages soient identiques
  if (touched || classified.some((patch) => patch.status !== 'unchanged')) {
    writeConfig(ctx.root, config)
  }
}

function finishPlatformFiles(ctx, spec, run) {
  if (spec.auth.kind !== 'xsuaa') return
  if (spec.auth.xsuaa.tenantMode) setTenantMode(ctx.root, spec.auth.xsuaa.tenantMode)
  if (ctx.opts.regenerateXsuaa) regenerateXsuaa(ctx.root, run)
}

/**
 * Applique l'environnement : aperçu, confirmation des conflits, commandes `cds add`,
 * fusion structurelle de la config, validations. Tout échec restaure les fichiers.
 */
async function applyEnvironment(ctx, rawSpec, deps = {}) {
  const spec = rawSpec
  const { warnings } = assertValidSpec(spec, ctx.root)
  const run = deps.run
  const secrets = specSecrets(spec)
  const commands = buildCommands(spec, { amsSupportsFor: spec.auth.ams ? supportsFor(run) : true })
  const config = readConfig(ctx.root)
  const classified = classifyPatches(config.peek(), buildPatches(spec))
  const conflicts = findConflicts(config.peek(), spec, classified)
  if (spec.auth.ams && !commands.some((args) => args.includes('--for') && args[1] === 'ams')) {
    warnings.push(
      '`cds add ams --for` non pris en charge par ce cds-dk : profil à appliquer à la main.'
    )
  }
  const mtaOptions = parseMtaOptions(ctx.opts)
  const bootstrap = await mtaBootstrapCommands(ctx, mtaOptions)
  commands.push(...bootstrap)
  printPlan(ctx, { spec, commands, classified, config, warnings, conflicts })
  const mtaPreview = await planMta(ctx, spec, mtaOptions)
  printMtaPlan(ctx, mtaPreview, mtaOptions, { bootstrapping: bootstrap.length > 0 })
  if (mtaPreview.status === 'no-base' && mtaOptions.file && bootstrap.length === 0) {
    throw new CliError(
      'mta.yaml absent : impossible de créer le .mtaext demandé (--create-mta ou "cds add mta").'
    )
  }
  if (ctx.writer.dryRun) {
    ctx.out.warn('Mode --dry-run : aucun fichier n’a été écrit.')
    return { applied: false, commands, conflicts, warnings, checks: [], mta: mtaPreview }
  }
  if (ctx.prompter.interactive && !(await ctx.prompter.confirm('Apply environment ?', true))) {
    throw new CliError('Opération annulée (Cancel) : rien n’a été modifié.')
  }
  let overwrite = false
  if (conflicts.length > 0) {
    overwrite = await ctx.prompter.confirm('Écraser la configuration existante en conflit ?', false)
    if (!overwrite)
      throw new CliError('Opération annulée : conflits non confirmés (rien n’a été modifié).')
  }
  const snapshot = snapshotProject(ctx.root)
  const textBefore = fs.readFileSync(path.join(ctx.root, config.file), 'utf8')
  try {
    runCommands(ctx, commands, run, secrets)
    applyConfig(ctx, spec, overwrite, textBefore)
    finishPlatformFiles(ctx, spec, run)
    saveMetadata(ctx.root, spec)
    const mta = await applyMta(ctx, spec, await planMta(ctx, spec, mtaOptions))
    const checks = verifyEnvironment({
      profile: spec.profile.name,
      run,
      skipBuild: Boolean(ctx.opts.skipBuild),
      secrets
    })
    const failed = checks.filter((check) => check.critical && !check.ok)
    if (failed.length > 0) {
      throw new CliError(
        `Validation échouée :\n${failed.map((c) => `${c.name}: ${c.detail}`).join('\n')}`
      )
    }
    return { applied: true, commands, conflicts, warnings, checks, mta }
  } catch (error) {
    restoreProject(snapshot)
    throw error
  }
}

module.exports = { applyEnvironment, supportsFor, META_FILE }
