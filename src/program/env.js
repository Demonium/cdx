/** Domaine « environnements » : profils de déploiement (MTA, xsuaa) — ajout, liste, retrait. */
const { createContext } = require('../context')
const { removeEnvironment } = require('../env/mta/sync')
const { registerEnv: registerEnvCommands, registerEnvAdd } = require('../commands/envCli')
const { writeOptions, wrap } = require('./options')

const registerEnv = (program) => registerEnvCommands(program, wrap)
const registerAddEnv = (add) => registerEnvAdd(add, wrap)

/** `remove environment <profile>` : retire le .mtaext et l'entrée du manifeste. */
function registerRemove(program) {
  const remove = program.command('remove').description('retire une brique du projet')
  writeOptions(
    remove
      .command('environment <profile>')
      .description('retire le .mtaext et l’entrée du manifeste')
  ).action(wrap((opts, [profile]) => removeEnvironment(createContext(opts), profile)))
}

module.exports = { registerEnv, registerAddEnv, registerRemove }
