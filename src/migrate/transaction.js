const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('../core/errors')
const { renderDiff } = require('../core/diff')
const { snapshotProject, restoreProject } = require('../env/snapshot')

const EXIT_UNSUPPORTED = 3
const EXIT_VALIDATION = 4
const EXIT_SIGINT = 130

/** Écrit un fichier du projet (dossiers créés au besoin, contenu tel quel : aucun reformatage). */
function writeFile(root, relative, content) {
  const file = path.join(root, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content, 'utf8')
}

function printDiff(out, before, after) {
  renderDiff(before, after).forEach((entry) => {
    if (entry.startsWith('+')) out.added(entry)
    else if (entry.startsWith('-')) out.removed(entry)
    else out.dim(entry)
  })
}

/** Première erreur renvoyée par une liste de validateurs `(root, changes) => string | null`. */
function firstFailure(root, changes, validators) {
  for (const validate of validators) {
    const failure = validate(root, changes)
    if (failure) return failure
  }
  return null
}

/**
 * Exécute `apply()` puis `check()` (message d'échec ou null). Au moindre échec, ou à Ctrl+C,
 * le projet est restauré à l'octet près à partir d'un instantané pris avant toute écriture.
 */
async function applyWithRollback(ctx, apply, check) {
  const snapshot = snapshotProject(ctx.root)
  const onInterrupt = () => {
    restoreProject(snapshot)
    process.exit(EXIT_SIGINT)
  }
  process.once('SIGINT', onInterrupt)
  try {
    await apply()
    const failure = check()
    if (failure) throw new CliError(`Validation échouée : ${failure}`, EXIT_VALIDATION)
  } catch (error) {
    restoreProject(snapshot)
    ctx.out.warn('État d’origine restauré.')
    throw error
  } finally {
    process.removeListener('SIGINT', onInterrupt)
  }
}

module.exports = {
  EXIT_UNSUPPORTED,
  EXIT_VALIDATION,
  writeFile,
  printDiff,
  firstFailure,
  applyWithRollback
}
