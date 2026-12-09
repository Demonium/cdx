/** Domaine « MCP » : exposition des services aux agents IA (@cap-js/mcp) et outils dédiés. */
const { createContext } = require('../context')
const { runAddMcp } = require('../commands/mcp')
const { runAddMcpCapability } = require('../commands/mcpCapability')
const { writeOptions, returnsOption, wrap } = require('./options')

/** `add mcp capability <name>` : action non liée (outil MCP) sur un service exposé en MCP. */
function registerCapability(mcp) {
  const capability = writeOptions(
    mcp
      .command('capability <name>')
      .description('ajoute une action non liée (outil MCP) à un service exposé en MCP')
  )
    .option('--service <name>', 'service MCP cible (obligatoire s’il y en a plusieurs)')
    .option('--entity <name>', 'entité du service sur laquelle agit la capacité (sinon choix)')
    .option('--fields <list>', 'colonnes de l’entité en paramètres, typées comme le schéma')
    .option('--params <list>', 'paramètres libres en plus : nom:Type,… (la clé est ajoutée seule)')
    .option('--description <text>', 'description de l’outil, lue par l’agent IA')
    .option('--search', 'recherche : les colonnes de --fields sont des critères, résultat en liste')
  returnsOption(capability)
    .option('--per-action-tool', 'un outil MCP par action (cds.mcp.per_action_tool)')
    .option('--no-tests', 'ne génère pas les tests')
    .action(wrap((opts, [name]) => runAddMcpCapability(createContext(opts), name)))
}

/** `add mcp [name]` : expose des services via le protocole MCP (@cap-js/mcp, annotation @mcp). */
function registerAddMcp(add) {
  const mcp = writeOptions(
    add
      .command('mcp [name]')
      .description(
        'expose des services CAP via MCP (@mcp) ; avec un nom, crée un service dédié aux agents IA'
      )
  )
    .option('--service <list>', 'services existants à exposer (sinon sélection interactive)')
    .option('--entities <list>', 'avec un nom : entités projetées dans le service dédié')
    .option('--service-path <path>', 'avec un nom : dossier du service (défaut : srv/<nom>)')
    .option('--mcp-path <segment>', 'endpoint personnalisé /mcp/<segment> (un seul service)')
    .action(wrap((opts, [name]) => runAddMcp(createContext(opts), name)))
  registerCapability(mcp)
}

module.exports = { registerAddMcp }
