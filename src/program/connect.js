/** Domaine « connexions » : schéma de la base (db) et services OData (systèmes SAP, cds import). */
const { createContext } = require('../context')
const { runConnectAdd, runConnectList, runConnectImport } = require('../commands/connect')
const { runDev, DEFAULT_PROXY_PORT } = require('../commands/dev')
const { registerConnectDb } = require('./model')
const { writeOptions, wrap } = require('./options')

function registerConnect(program) {
  const connect = program
    .command('connect')
    .description('déclare le schéma de la base (db) ou un service OData (odata)')
  registerConnectDb(connect)
  writeOptions(
    connect
      .command('add <system>')
      .description('enregistre un système SAP dans .cdx/systems.json (jamais de mot de passe)')
  )
    .option('--url <url>', 'URL du système (https://hôte:port)')
    .option('--client <client>', 'mandant SAP (3 chiffres)')
    .option('--user <user>', 'utilisateur SAP')
    .option(
      '--password-env <name>',
      'variable du mot de passe (défaut : CDX_SAP_<SYSTEME>_PASSWORD)'
    )
    .action(wrap((opts, [system]) => runConnectAdd(createContext(opts), system)))
  connect
    .command('list')
    .description('liste les systèmes SAP enregistrés')
    .action(wrap((opts) => runConnectList(createContext(opts))))
  writeOptions(
    connect
      .command('odata [system]')
      .description('choisit un service OData du système (liste filtrable) puis lance cds import')
  )
    .option('--service <name>', 'nom technique du service (sinon liste filtrable)')
    .option('--version <version>', 'catalogues interrogés : v2 | v4 | all', 'all')
    .option('--as <format>', 'format produit par cds import : cds | csn | json')
    .option('--entities <list>', 'entités distantes exposées par le service consommateur')
    .option('--consumer <name>', 'nom du service CAP consommateur (défaut : <Service>Service)')
    .option(
      '--crud [ops]',
      'écritures déléguées à SAP : create,update,delete (défaut : lecture seule)'
    )
    .option('--no-tests', 'sans tests générés pour les entités distantes')
    .option('--no-consumer', 'importe le modèle sans générer le service consommateur')
    .action(wrap((opts, [system]) => runConnectImport(createContext(opts), system)))
}

/** `cdx run` : cds watch + proxy OData vers les systèmes SAP, rechargé à chaud. */
function registerRun(program) {
  program
    .command('run')
    .description('lance cds watch et un proxy OData local vers les systèmes SAP (rechargé à chaud)')
    .option('--proxy-port <port>', 'port du proxy OData (127.0.0.1)', String(DEFAULT_PROXY_PORT))
    .option('--port <port>', 'port de cds watch (défaut : celui de cds, 4004)')
    .option('--interactive', 'force la saisie des mots de passe manquants')
    .option('--yes', 'mode non interactif (mot de passe manquant : appels en 502)')
    .action(wrap((opts) => runDev(createContext(opts))))
}

module.exports = { registerConnect, registerRun }
