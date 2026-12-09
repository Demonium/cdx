/** Domaine « modèle CDS » : schémas, entités et synchronisation du code avec le CDS. */
const { createContext } = require('../context')
const { runAddSchema } = require('../commands/schema')
const { runEntity } = require('../commands/entity')
const { runCodegenAndExpose } = require('../commands/feature')
const { runSync } = require('../commands/sync')
const { runWatch } = require('../commands/watch')
const { syncEnvironment } = require('../env/mta/sync')
const { writeOptions, wrap } = require('./options')

/** `connect db` : crée (ou complète sans jamais l'écraser) le schéma CDS de la base sous db/. */
function registerConnectDb(connect) {
  connect
    .command('db [name]')
    .description(
      'déclare le schéma CDS de la base sous db/ (jamais d’écrasement), branche l’index et valide par compilation'
    )
    .option('--file <path>', 'fichier cible sous db/ (défaut : db/<nom>.cds, sinon db/schema.cds)')
    .option('--namespace <name>', 'namespace CDS du schéma (sinon choix interactif, ou aucun)')
    .option('--with-common-aspects', 'importe cuid et managed depuis @sap/cds/common')
    .option('--index <file>', 'index à mettre à jour ou créer (défaut : db/index.cds s’il existe)')
    .option('--no-update-index', 'ne touche jamais à un index')
    .option('--force', 'autorise l’ajout d’un namespace à un fichier existant déjà peuplé (.bak)')
    .option('--dry-run', 'affiche le plan sans rien écrire')
    .option('--interactive', 'force le questionnaire interactif')
    .option('--yes', 'répond oui aux confirmations (mode non interactif)')
    .option('--json', 'sortie JSON stable (aucune autre sortie)')
    .action(wrap((opts, [name]) => runAddSchema(createContext(opts), name)))
}

/** `add entity` : entité CDS, puis (sauf --no-codegen) code des couches et exposition. */
function registerEntity(generate) {
  writeOptions(generate.command('entity <name>').description('crée une entité dans un schéma CDS'))
    .option('--schema <path>', 'fichier CDS à modifier')
    .option('--namespace <name>', 'namespace de l’entité')
    .option('--without-namespace', 'autorise un fichier sans namespace')
    .option(
      '--without-schema',
      'déclare l’entité dans le service srv/ (--service, --service-path) : rien n’est écrit sous db/'
    )
    .option('--fields <definition>', 'champs : nom:Type(params):required,…')
    .option('--aspects <list>', 'aspects CDS : cuid,managed')
    .option('--key <field>', 'champ clé si cuid n’est pas utilisé')
    .option('--no-backup', 'ne crée pas de sauvegarde .bak')
    .option('--no-codegen', 'ne génère ni classes ni CSV (CDS seulement)')
    .option('--service <name>', 'expose aussi l’entité dans ce service')
    .option('--service-path <path>', 'dossier du service (défaut : srv/<namespace>)')
    .option(
      '--from <source>',
      'base de l’entité : manual (défaut, champs saisis) | db (champs copiés, --based-on) | odata (service importé, --odata-service)'
    )
    .option('--based-on <fqn>', 'entité de db/ dont les champs sont copiés (avec --from db)')
    .option('--odata-service <id>', 'service OData importé cds.requires (avec --from odata)')
    .option('--entities <list>', 'entités du service OData à exposer (avec --from odata)')
    .option('--consumer <name>', 'service CAP consommateur (avec --from odata)')
    .action(
      wrap(async (opts, [name]) => {
        const ctx = createContext(opts)
        const created = await runEntity(ctx, name)
        if (created && opts.codegen !== false) await runCodegenAndExpose(ctx, created.fqn)
      })
    )
}

function registerSync(program) {
  const sync = writeOptions(
    program.command('sync').description('synchronise le code généré avec le CDS')
  )
    .option('--check', 'échoue (code ≠ 0) si le code est désynchronisé, sans rien écrire')
    .option('--watch', 'surveille db/ et srv/')
    .option('--accept-breaking', 'accepte les suppressions / changements incompatibles')
    .option('--tests', 'exécute npm test après synchronisation')
  sync
    .command('entity <fqn>')
    .action(wrap((opts, [fqn]) => runSync(createContext(opts), 'entity', fqn)))
  sync.command('all').action(wrap((opts) => runSync(createContext(opts), 'all')))
  sync
    .command('environment <profile>')
    .description('réaligne le .mtaext du profil sur mta.yaml (--check : lecture seule)')
    .action(wrap((opts, [profile]) => syncEnvironment(createContext(opts), profile)))
  sync.action(
    wrap(async (opts) => {
      if (!opts.watch && !opts.check) return sync.help()
      const ctx = createContext(opts)
      if (opts.check) return runSync(ctx, 'all')
      await runSync(ctx, 'all')
      runWatch(ctx)
    })
  )
}

/** `cdx watch` : équivalent de `sync --watch`, comme `cds watch`. */
function registerWatch(program) {
  writeOptions(program.command('watch').description('synchronise en continu db/ et srv/'))
    .option('--accept-breaking', 'accepte les suppressions / changements incompatibles')
    .action(
      wrap(async (opts) => {
        const ctx = createContext(opts)
        await runSync(ctx, 'all')
        runWatch(ctx)
      })
    )
}

module.exports = { registerConnectDb, registerEntity, registerSync, registerWatch }
