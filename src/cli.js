const { Command } = require('commander')
const pkg = require('../package.json')
const project = require('./program/project')
const model = require('./program/model')
const layers = require('./program/layers')
const ui = require('./program/ui')
const mcp = require('./program/mcp')
const env = require('./program/env')
const connect = require('./program/connect')

/**
 * Assemble la CLI : chaque domaine (src/program/<domaine>.js) enregistre ses propres commandes.
 * L'ordre des appels fixe l'ordre d'affichage dans l'aide.
 */
function buildProgram() {
  const program = new Command()
  program
    .name('cdx')
    .description('Scaffolding SAP CAP en couches inspiré de NestJS')
    .version(pkg.version)
  project.registerSetup(program)
  const add = program
    .command('add')
    .description(
      'ajoute une brique à un projet CAP : entity, service, handler, action, crud, web, env…'
    )
  layers.registerGenerators(add, layers.CDS_NAMES)
  model.registerAddSchema(add)
  project.registerAnalyze(program)
  project.registerAddTypescript(add)
  ui.registerAddWeb(add)
  mcp.registerAddMcp(add)
  env.registerAddEnv(add)
  layers.registerGenerators(
    program
      .command('generate', { hidden: true })
      .alias('g')
      .description('[déprécié] utiliser "add"'),
    layers.LEGACY_NAMES
  )
  model.registerSync(program)
  model.registerWatch(program)
  project.registerConvert(program)
  ui.registerWeb(program)
  env.registerEnv(program)
  connect.registerConnect(program)
  connect.registerDev(program)
  project.registerDoctor(program)
  env.registerRemove(program)
  return program
}

async function main(argv) {
  await buildProgram().parseAsync(argv)
}

module.exports = { buildProgram, main }
