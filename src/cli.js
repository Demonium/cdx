const { Command } = require('commander')
const pkg = require('../package.json')
const project = require('./program/project')
const connect = require('./program/connect')
const layers = require('./program/layers')

/**
 * Assemble la CLI : chaque domaine (src/program/<domaine>.js) enregistre ses propres commandes.
 * Version basique : init, add (entity, classes, service CDS) et son alias historique "generate".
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
    .description('ajoute une brique à un projet CAP : entity, domain, repository, service…')
  layers.registerGenerators(add, layers.CDS_NAMES)
  project.registerAddTypescript(add)
  connect.registerConnect(program)
  connect.registerRun(program)
  layers.registerGenerators(
    program
      .command('generate', { hidden: true })
      .alias('g')
      .description('alias historique de "add"'),
    layers.LEGACY_NAMES
  )
  return program
}

async function main(argv) {
  await buildProgram().parseAsync(argv)
}

module.exports = { buildProgram, main }
