/** Domaine « projet » : cycle de vie et santé du projet CAP (init, analyse, migration, diagnostic). */
const { createContext } = require('../context')
const { runInit } = require('../commands/init')
const { runAdopt } = require('../commands/adopt')
const { runMigrate } = require('../commands/migrate')
const { runAnalyze } = require('../commands/analyze')
const { runAddTypescript } = require('../commands/typescript')
const { runConvert } = require('../commands/convert')
const { runDoctor } = require('../commands/doctor')
const { writeOptions, wrap } = require('./options')

/** `init`, `adopt`, `migrate` : mise en place du projet (avant les commandes `add`). */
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
  writeOptions(
    program
      .command('adopt')
      .description('analyse un projet CAP existant et classe ses fichiers (n’écrit que .cdx/)')
  ).action(wrap((opts) => runAdopt(createContext(opts))))
  writeOptions(
    program
      .command('migrate')
      .description('migre le projet (esm | entity-folders) avec aperçu, sauvegarde et rollback')
  )
    .option('--to <target>', 'esm | entity-folders', 'esm')
    .action(wrap((opts) => runMigrate(createContext(opts))))
}

function registerAnalyze(program) {
  program
    .command('analyze')
    .description(
      'analyse le projet CAP : runtime, modules, namespaces et schémas CDS (lecture seule)'
    )
    .option('--json', 'sortie JSON stable')
    .action(wrap((opts) => runAnalyze(createContext(opts))))
}

function registerAddTypescript(add) {
  writeOptions(
    add
      .command('typescript')
      .description('prépare TypeScript strict (cds-typer, tsconfig, imports)')
  ).action(wrap((opts) => runAddTypescript(createContext(opts))))
}

function registerConvert(program) {
  writeOptions(
    program
      .command('convert')
      .description('aligne le JS généré (ESM / CommonJS) sur le package.json')
  )
    .option('--to <mode>', 'auto (défaut, lit "type" du package.json) | esm | cjs')
    .action(wrap((opts) => runConvert(createContext(opts))))
}

function registerDoctor(program) {
  program
    .command('doctor')
    .description('vérifie le projet CAP et l’ossature générée')
    .option('--fix', 'corrections non destructives')
    .option('--environment <profile>', 'contrôle aussi le .mtaext et le manifeste du profil')
    .action(wrap((opts) => runDoctor(createContext(opts))))
}

module.exports = {
  registerSetup,
  registerAnalyze,
  registerAddTypescript,
  registerConvert,
  registerDoctor
}
