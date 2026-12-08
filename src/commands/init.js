const path = require('node:path')
const { CliError } = require('../core/errors')
const { assertCapProject, isCapProject } = require('../core/project')
const { parseList } = require('../core/validate')
const { readManifest, saveManifest } = require('../gen/manifest')
const { writeScaffold, writeKeepFiles } = require('../gen/scaffold')
const { layoutOf } = require('../gen/layout')
const { runCds } = require('../env/exec')
const { createContext } = require('../context')
const { runAddTypescript } = require('./typescript')

/** Nom de dossier simple : pas de séparateur ni de `..` (le projet est créé sous le dossier courant). */
const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
/** Feature `cds init --add` : identifiant en minuscules (ex. hana, mta, side-by-side-extensibility). */
const FEATURE = /^[a-z0-9][a-z0-9-]*$/
/** cdx ne génère que du Node.js : un projet Java n'aurait pas de couches exploitables. */
const UNSUPPORTED_FEATURES = new Set(['java'])

function assertProjectName(name) {
  if (!PROJECT_NAME.test(name ?? '')) {
    throw new CliError(
      `Nom de projet invalide : "${name}" (lettres, chiffres, . _ -, sans chemin).`
    )
  }
  return name
}

/** Arguments de `cds init`, validés un à un (lancé sans shell). */
function cdsInitArgs(project, add) {
  const features = parseList(add)
  const invalid = features.find((feature) => !FEATURE.test(feature))
  if (invalid) throw new CliError(`Feature cds init invalide : "${invalid}".`)
  if (features.some((feature) => UNSUPPORTED_FEATURES.has(feature))) {
    throw new CliError(
      'cdx génère du code Node.js : un projet Java (--add java) n’est pas pris en charge.'
    )
  }
  return [
    'init',
    project,
    '--nodejs',
    ...(features.length > 0 ? ['--add', features.join(',')] : [])
  ]
}

/**
 * Projet à créer : le nom donné, sinon aucun si le dossier courant est déjà un projet CAP,
 * sinon demandé en interactif — jamais de `cds init` implicite dans un dossier quelconque.
 */
async function resolveProject(ctx, name) {
  if (name) return assertProjectName(name)
  if (isCapProject(ctx.root)) return null
  if (!ctx.prompter.interactive) {
    throw new CliError(
      'Ce dossier n’est pas un projet CAP : lance "cdx init <projet>" pour en créer un avec cds init, ' +
        'ou place-toi à la racine d’un projet CAP existant.'
    )
  }
  return assertProjectName(await ctx.prompter.input('Nom du projet CAP à créer (cds init) :'))
}

/** Ossature cdx (src/, test/, .cdx/) dans un projet CAP : additive, sans rien écraser. */
async function scaffold(ctx) {
  assertCapProject(ctx.root)
  ctx.manifest = await readManifest(ctx.root)
  ctx.manifest.language ??= ctx.lang
  await writeScaffold(ctx.writer, ctx.manifest)
  await writeKeepFiles(ctx.writer, layoutOf(ctx.manifest))
  await saveManifest(ctx.writer, ctx.manifest)
  ctx.out.title('cdx init')
  ctx.writer.printSummary()
  const created = ctx.writer.results.filter((r) => r.status === 'created').length
  const skipped = ctx.writer.results.filter((r) => r.status === 'skipped').length
  ctx.out.success(`${created} fichier(s) créé(s), ${skipped} ignoré(s) (déjà présents).`)
}

/** `cds init <projet> --nodejs [--add …]`, puis l'ossature cdx dans le nouveau dossier. */
async function createProject(ctx, project) {
  const target = path.join(ctx.root, project)
  const child = () => createContext(ctx.opts, { root: target, prompter: ctx.prompter })
  if (isCapProject(target)) {
    ctx.out.info(`${project} est déjà un projet CAP : cds init n’est pas relancé.`)
    return scaffold(child())
  }
  const args = cdsInitArgs(project, ctx.opts.add)
  ctx.out.title('cdx init')
  ctx.out.info(`  cds ${args.join(' ')}`)
  if (ctx.writer.dryRun) {
    ctx.out.info('  puis l’ossature cdx (src/, test/, .cdx/) dans le nouveau projet')
    ctx.out.warn('Mode --dry-run : cds init n’a pas été lancé, aucun fichier écrit.')
    return
  }
  const result = runCds(ctx.root, args)
  if (!result.ok) {
    throw new CliError(`cds init a échoué :\n${(result.stderr || result.stdout).trim()}`)
  }
  if (ctx.opts.lang === 'ts') await runAddTypescript(child())
  await scaffold(child())
  ctx.out.info(`Prochaines étapes : cd ${project} && npm install`)
}

/**
 * `cdx init [projet]` : avec un nom, crée le projet CAP via `cds init` puis l'ossature cdx ;
 * sans nom, dans un projet CAP existant, ajoute seulement l'ossature (jamais d'écrasement).
 */
async function runInit(ctx, name) {
  const project = await resolveProject(ctx, name)
  if (project === null) return scaffold(ctx)
  return createProject(ctx, project)
}

module.exports = { runInit }
