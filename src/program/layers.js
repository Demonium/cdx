/** Domaine « couches applicatives » : domaine, repository, service, handler, actions, CRUD. */
const { createContext } = require('../context')
const { runFeature } = require('../commands/feature')
const { runFromEntity } = require('../commands/fromEntity')
const { runPart } = require('../commands/parts')
const { runAction } = require('../commands/action')
const { runCrud } = require('../commands/crud')
const { runCdsService } = require('../commands/cdsService')
const { DEFAULT_RULE } = require('../gen/restrict')
const { writeOptions, generationOptions, returnsOption, wrap } = require('./options')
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

function registerCrud(generate) {
  writeOptions(
    generate
      .command('crud')
      .description('CRUD d’une entité d’un service : standard CAP ou couches personnalisées')
  )
    .option('--service <name>', 'service cible (sinon choix interactif)')
    .option('--entity <name>', 'entité exposée par le service (sinon choix interactif)')
    .option('--default', 'CRUD natif de CAP (aucun handler)')
    .option('--override', 'handlers CREATE/UPDATE/DELETE via service → domaine → repository')
    .option(
      '--restrict [rule]',
      'règle @restrict OPS=rôles (répétable), ex. "CREATE,UPDATE,DELETE=admin" ; sans valeur : tout=authenticated-user',
      (value, previous) => [...previous, value ?? DEFAULT_RULE],
      []
    )
    .option('--no-xs-security', 'ne crée / ne met pas à jour xs-security.json')
    .option('--operations <list>', 'avec --override : create,update,delete (défaut : les trois)')
    .option('--no-tests', 'ne génère pas les tests')
    .action(wrap((opts) => runCrud(createContext(opts))))
}

function registerAction(generate) {
  const action = writeOptions(
    generate
      .command('action <name>')
      .description('ajoute une action à un service et une entité précis (+ code src)')
  )
    .option('--service <name>', 'service cible (sinon choix interactif)')
    .option('--entity <name>', 'entité exposée par le service (sinon choix interactif)')
    .option('--params <list>', 'paramètres : nom:Type,… (ex. quantity:Integer,reason:String(100))')
  returnsOption(action)
    .option(
      '--restrict [roles]',
      'restreint l’action à ces rôles (sans valeur : authenticated-user)'
    )
    .option('--no-xs-security', 'ne crée / ne met pas à jour xs-security.json')
    .option('--no-tests', 'ne génère pas les tests')
    .action(wrap((opts, [arg]) => runAction(createContext(opts), arg)))
}

function registerFromEntity(generate) {
  writeOptions(generate.command('from-entity <fqn>').description('génère depuis une entité CDS'))
    .option('--repository', 'génère le repository')
    .option('--application-service', 'génère le service applicatif')
    .option('--handler', 'génère le service applicatif (handler via "feature")')
    .option('--no-tests', 'ne génère pas les tests')
    .action(wrap((opts, [fqn]) => runFromEntity(createContext(opts), fqn)))
}

/** Générateurs (sous `add`, et sous `generate` avec les noms historiques). */
function registerGenerators(generate, names) {
  registerParts(generate, names)
  registerCdsService(generate, names)
  registerCrud(generate)
  registerAction(generate)
  registerFromEntity(generate)
  registerEntity(generate)
}

module.exports = { registerGenerators, LEGACY_NAMES, CDS_NAMES }
