const out = require('../core/logger')
const { CliError } = require('../core/errors')

/** Options communes à toute commande qui écrit dans le projet. */
const writeOptions = (cmd) =>
  cmd
    .option('--force', 'autorise l’écrasement explicite (sauvegarde .bak)')
    .option('--dry-run', 'affiche les changements sans écrire')
    .option('--interactive', 'force le questionnaire interactif')
    .option('--yes', 'répond oui aux confirmations (mode non interactif)')
    .option('--numeric-strategy <mode>', 'preserve | number | bigint', 'preserve')
    .option(
      '--lang <lang>',
      'js | ts (défaut : celui du projet, sinon ts si tsconfig.json et typescript sont présents)'
    )

/** Options des générateurs de couches (domaine, repository, service, handler, feature). */
const generationOptions = (cmd) =>
  writeOptions(cmd)
    .option('--entity <name>', 'nom de l’entité CDS (défaut : pluriel du nom)')
    .option('--namespace <name>', 'namespace CDS')
    .option('--service <name>', 'nom du service CAP')
    .option('--service-path <path>', 'dossier du service (ex. srv/orders)')
    .option('--actions <list>', 'actions séparées par des virgules')
    .option('--no-tests', 'ne génère pas les tests')

/** Option `--returns` partagée par les actions liées et les capacités MCP. */
const returnsOption = (cmd) =>
  cmd.option(
    '--returns <entity>',
    'entité retournée, existante (exposée au besoin) | none ; défaut : l’entité de base'
  )

/** Exécute une commande en traduisant les CliError en code de sortie non nul. */
function wrap(handler) {
  return async (...args) => {
    const cmd = args[args.length - 1]
    try {
      await handler(cmd.optsWithGlobals(), args.slice(0, -2))
    } catch (error) {
      out.error(error instanceof CliError ? error.message : `Erreur inattendue : ${error.message}`)
      process.exitCode = error instanceof CliError ? error.exitCode : 1
    }
  }
}

module.exports = { writeOptions, generationOptions, returnsOption, wrap }
