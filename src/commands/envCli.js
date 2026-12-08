const { createContext } = require('../context')
const { runEnvAdd, runEnvList, runEnvXsuaa } = require('./env')

const collect = (value, previous) => [...previous, value]

function addOptions(cmd) {
  return cmd
    .option('--interactive', 'force l’assistant en 5 étapes')
    .option('--yes', 'confirme les conflits (mode non interactif)')
    .option('--dry-run', 'affiche le plan (commandes + diff) sans rien écrire')
    .option('--spec <file>', 'EnvironmentSpec JSON (fichier du projet)')
    .option('--profile <name>', 'nom technique du profil')
    .option('--label <text>', 'libellé lisible')
    .option('--type <type>', 'development | test | hybrid | staging | production | custom')
    .option('--description <text>', 'description')
    .option('--db <kind>', 'keep | sqlite | hana | hana-serverless | postgres')
    .option('--sqlite-mode <mode>', 'memory | file')
    .option('--sqlite-file <file>', 'fichier SQLite (dans le projet)')
    .option('--allow-sqlite-production', 'autorise SQLite dans un profil production')
    .option('--auth <kind>', 'keep | mocked | basic | dummy | jwt | xsuaa | ias | custom')
    .option('--xsuaa-plan <plan>', 'application | broker')
    .option('--tenant-mode <mode>', 'dedicated | shared')
    .option('--ams', 'avec IAS : ajoute aussi cds add ams')
    .option('--custom-impl <file>', 'auth personnalisée : fichier .js (auth.impl)')
    .option(
      '--user <spec>',
      'utilisateur simulé id[:motDePasse[:tenant[:rôles]]] (répétable)',
      collect,
      []
    )
    .option('--only-declared-users', 'mocked : "*": false (seuls les comptes déclarés)')
    .option('--data', 'ajoute cds add data (données d’entités, pas des comptes)')
    .option('--records <n>', 'nombre d’enregistrements par entité')
    .option('--content-type <type>', 'csv | json')
    .option('--filter <pattern>', 'filtre d’entités')
    .option('--out <dir>', 'dossier de sortie des données')
    .option('--keys-only', 'clés uniquement')
    .option('--regenerate-xsuaa', 'régénère xs-security.json (cds compile srv --to xsuaa)')
    .option('--skip-build', 'ne lance pas cds build --profile')
    .option(
      '--mtaext <file>',
      'fichier .mtaext du profil (défaut : mta-dev|hybrid|qua|prod.mtaext)'
    )
    .option('--no-mtaext', 'ne crée pas de .mtaext (environnement incomplet)')
    .option('--mtaext-pattern <pattern>', 'motif des noms de .mtaext, ex. ext-{short}.mtaext')
    .option('--create-mta', 'crée mta.yaml via "cds add mta" s’il est absent')
    .option('--memory <size>', 'mémoire des modules applicatifs, ex. 512M')
    .option('--disk <size>', 'quota disque des modules, ex. 1G')
    .option('--instances <n>', 'nombre d’instances des modules applicatifs')
    .option('--route <host>', 'route du module (répétable)', collect, [])
    .option('--param <key=value>', 'paramètre MTA sans secret (répétable)', collect, [])
    .option(
      '--btp-services <list>',
      'plans à surcharger : destination,connectivity,application-logs'
    )
}

/** Enregistre `cdx env add|list|xsuaa`. */
function registerEnv(program, wrap) {
  const env = program
    .command('env')
    .description('profils CAP : base, authentification, utilisateurs')
  addOptions(
    env.command('add').description('Environments → Add : crée / configure un profil CAP')
  ).action(wrap((opts) => runEnvAdd(createContext(opts))))
  env
    .command('list')
    .description('liste les profils CAP')
    .action(wrap((opts) => runEnvList(createContext(opts))))
  env
    .command('xsuaa')
    .description('régénère xs-security.json depuis les rôles du modèle')
    .action(wrap((opts) => runEnvXsuaa(createContext(opts))))
}

/** `cdx add env` : même assistant que `env add`, rangé sous `add` comme `cds add`. */
function registerEnvAdd(add, wrap) {
  addOptions(
    add.command('env').description('crée / configure un profil CAP (base, auth, users)')
  ).action(wrap((opts) => runEnvAdd(createContext(opts))))
  addOptions(
    add
      .command('environment <profile>')
      .description('ajoute un environnement : profil CAP + extension MTA (.mtaext)')
  ).action(wrap((opts, [profile]) => runEnvAdd(createContext({ ...opts, profile }))))
}

module.exports = { registerEnv, registerEnvAdd }
