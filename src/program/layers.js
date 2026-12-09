/** Domaine « couches applicatives » : domaine, repository, service, handler, service CAP. */
const { createContext } = require('../context')
const { runFeature } = require('../commands/feature')
const { runPart } = require('../commands/parts')
const { runCdsService } = require('../commands/cdsService')
const { writeOptions, generationOptions, wrap } = require('./options')
const { registerEntity } = require('./model')

/** Noms historiques (`generate`) : `service` = couche applicative, `cds-service` = service CAP. */
const LEGACY_NAMES = { applicationService: 'service', cdsService: 'cds-service' }
/** Noms calqués sur `cds add` : `service` = service CAP, la couche applicative est explicite. */
const CDS_NAMES = { applicationService: 'application-service', cdsService: 'service' }

/** Une couche isolée (domain, repository, service applicatif, handler) puis la feature complète. */
function registerParts(generate, names) {
  const parts = [
    ['domain', ['domain'], false],
    ['repository', ['repository'], false],
    [names.applicationService, ['service'], false],
    ['handler', ['service'], true]
  ]
  for (const [name, selected, expose] of parts) {
    generationOptions(generate.command(`${name} <name>`)).action(
      wrap((opts, [arg]) => runPart(createContext(opts), arg, selected, { expose }))
    )
  }
  generationOptions(generate.command('feature <name>').description('génère une feature complète'))
    .option('--fields <definition>', 'champs de l’entité à créer si absente')
    .option('--schema <path>', 'fichier CDS pour l’entité à créer')
    .action(wrap((opts, [arg]) => runFeature(createContext(opts), arg)))
}

function registerCdsService(generate, names) {
  writeOptions(
    generate
      .command(`${names.cdsService} <name>`)
      .description('génère un service CAP et choisit ses entités')
  )
    .option('--entities <list>', 'entités à exposer (sinon sélection interactive)')
    .option('--service-path <path>', 'dossier du service (défaut : srv/<nom sans Service>)')
    .option('--actions <list>', 'actions à générer pour chaque entité')
    .option('--no-tests', 'ne génère pas les tests')
    .action(wrap((opts, [name]) => runCdsService(createContext(opts), name)))
}

/** Générateurs (sous `add`, et sous `generate` avec les noms historiques). */
function registerGenerators(generate, names) {
  registerParts(generate, names)
  registerCdsService(generate, names)
  registerEntity(generate)
}

module.exports = { registerGenerators, LEGACY_NAMES, CDS_NAMES }
