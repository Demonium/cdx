/** Domaine « UI » : applications Fiori elements générées depuis les services. */
const { createContext } = require('../context')
const { runWeb } = require('../commands/web')
const { writeOptions, wrap } = require('./options')

const webOptions = (cmd) =>
  writeOptions(cmd)
    .option('--service <list>', 'services à traiter (défaut : tous ceux de srv/)')
    .option('--no-draft', 'sans @odata.draft.enabled')
    .option('--ui5-version <version>', 'minUI5Version du manifest')

/** `add web` : alias de `web generate`, dans le style `cds add`. */
function registerAddWeb(add) {
  webOptions(add.command('web').description('crée l’app Fiori elements de chaque service')).action(
    wrap((opts) => runWeb(createContext(opts), 'generate'))
  )
}

function registerWeb(program) {
  const web = program.command('web').description('génère / met à jour l’UI Fiori elements (app/)')
  webOptions(
    web.command('generate').description('crée l’app Fiori elements de chaque service')
  ).action(wrap((opts) => runWeb(createContext(opts), 'generate')))
  webOptions(web.command('update').description('réaligne l’UI sur les services et le schéma'))
    .option('--check', 'échoue (code ≠ 0) si l’UI est désalignée, sans rien écrire')
    .action(wrap((opts) => runWeb(createContext(opts), 'update')))
}

module.exports = { registerAddWeb, registerWeb }
