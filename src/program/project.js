/** Domaine « projet » : mise en place du projet CAP (init) et préparation TypeScript. */
const { createContext } = require('../context')
const { runInit } = require('../commands/init')
const { runAddTypescript } = require('../commands/typescript')
const { writeOptions, wrap } = require('./options')

/** `init` : mise en place du projet (avant les commandes `add`). */
function registerSetup(program) {
  writeOptions(
    program
      .command('init [project]')
      .description(
        'crée le projet CAP via cds init (si un nom est donné), puis l’ossature src/ et test/'
      )
  )
    .option('--add <features>', 'features passées à cds init --add (ex. sqlite,hana,mta)')
    .action(wrap((opts, [project]) => runInit(createContext(opts), project)))
}

function registerAddTypescript(add) {
  writeOptions(
    add
      .command('typescript')
      .description('prépare TypeScript strict (cds-typer, tsconfig, imports)')
  ).action(wrap((opts) => runAddTypescript(createContext(opts))))
}

module.exports = { registerSetup, registerAddTypescript }
