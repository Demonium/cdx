const { CliError } = require('../core/errors')
const { assertCapProject } = require('../core/project')
const { detectProject } = require('../core/projectKind')
const { planEsm, planPackage } = require('../migrate/planEsm')
const { defaultValidators } = require('../migrate/validators')
const { runEntityFolders } = require('../migrate/entityFolders')
const {
  EXIT_UNSUPPORTED,
  writeFile,
  printDiff,
  firstFailure,
  applyWithRollback
} = require('../migrate/transaction')

const SUPPORTED_TARGETS = ['esm', 'entity-folders']
const BACKUP_DIR = '.cdx/backups/migrate-esm'

function formatErrors(errors) {
  const lines = errors.map((e) => `  - ${e.path}:${e.line} ${e.reason}`)
  return `Migration refusée, aucun fichier modifié. Constructions non gérées :\n${lines.join('\n')}`
}

function preview(ctx, changes) {
  ctx.out.title(`cdx migrate --to esm : ${changes.length} fichier(s)`)
  for (const change of changes) {
    ctx.out.info(`  ~ ${change.path}`)
    if (ctx.opts.dryRun) printDiff(ctx.out, change.before, change.after)
  }
}

function applyChanges(root, changes) {
  for (const change of changes) {
    // suffixe .bak : un runner de tests ne doit pas découvrir les copies d'origine
    writeFile(root, `${BACKUP_DIR}/${change.path}.bak`, change.before)
    writeFile(root, change.path, change.after)
  }
}

/** CommonJS → ESM : conversion par AST, aperçu, sauvegarde, validation réelle, rollback. */
async function runEsm(ctx, validators) {
  const plan = planEsm(ctx.root, detectProject(ctx.root))
  if (plan.errors.length > 0) throw new CliError(formatErrors(plan.errors), EXIT_UNSUPPORTED)
  const pkg = planPackage(ctx.root)
  const changes = [...plan.targets, ...(pkg ? [pkg] : [])]
  if (changes.length === 0) {
    ctx.out.success('Déjà en ESM : aucun changement.')
    return { changed: 0 }
  }
  preview(ctx, changes)
  if (ctx.opts.dryRun) return { changed: changes.length, dryRun: true }
  await applyWithRollback(
    ctx,
    () => applyChanges(ctx.root, changes),
    () => firstFailure(ctx.root, changes, validators)
  )
  ctx.out.success(`${changes.length} fichier(s) migré(s). Sauvegardes : ${BACKUP_DIR}/`)
  return { changed: changes.length }
}

/**
 * `cdx migrate --to esm|entity-folders` : aperçu (--dry-run), sauvegarde, validation
 * réelle et rollback automatique. Idempotent : une seconde exécution ne change rien.
 */
async function runMigrate(ctx, { validators } = {}) {
  const target = ctx.opts.to ?? 'esm'
  if (!SUPPORTED_TARGETS.includes(target)) {
    throw new CliError(`--to ${target} non supporté (${SUPPORTED_TARGETS.join('|')}).`)
  }
  assertCapProject(ctx.root)
  if (target === 'entity-folders') return runEntityFolders(ctx, validators ? { validators } : {})
  return runEsm(ctx, validators ?? defaultValidators)
}

module.exports = { runMigrate, BACKUP_DIR }
