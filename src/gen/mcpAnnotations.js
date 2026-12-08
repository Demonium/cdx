const { CliError } = require('../core/errors')
const { maskComments } = require('../cds/cdsEdit')
const { splitWords } = require('../core/names')
const { indexImportPath } = require('./srvCds')

/** Fichier unique regroupant les annotations @mcp (additif, jamais dans les .cds des services). */
const MCP_FILE = 'srv/mcp.cds'
const MCP_PREFIX = '/mcp'
const HEADER = [
  '// Services exposés via le protocole MCP (@cap-js/mcp), géré par "cdx add mcp".',
  '// Retirer une ligne "annotate" retire l’endpoint /mcp/<service> correspondant.',
  ''
].join('\n')

const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/**
 * Annotations de protocole lues par CAP (lib/srv/protocols) : dès qu'une est présente, CAP ne
 * sert plus QUE les protocoles annotés — sans elles, il sert le protocole par défaut (OData).
 */
const PROTOCOL_ANNOTATIONS = ['@odata', '@odata-v4', '@odata-v2', '@rest', '@hcql', '@graphql']

const hasExplicitProtocol = (annotations) =>
  Object.keys(annotations).some(
    (key) => PROTOCOL_ANNOTATIONS.includes(key) || key.startsWith('@protocol.')
  )

/**
 * Cible d'annotation pour un service ({ name, file, annotations } issus du CSN) :
 * - `keepOdata` : ajoute @odata si le service n'avait aucun protocole explicite, sinon
 *   @mcp seul remplacerait OData (le service ne serait plus servi qu'en MCP) ;
 * - `mcpPath` : explicite si @path est absolu, car CAP ne préfixe alors pas /mcp
 *   (l'endpoint MCP prendrait la place de l'endpoint OData).
 */
function mcpTarget({ name, file, annotations }, mcpPathOption) {
  if (annotations['@protocol'] !== undefined) {
    throw new CliError(
      `${name} est piloté par @protocol : @mcp y serait ignoré. Ajoute 'mcp' à sa liste @protocol.`
    )
  }
  const path = typeof annotations['@path'] === 'string' ? annotations['@path'] : undefined
  const absolute = path?.startsWith('/') ? path.replace(/^\/+/, '') : undefined
  return {
    name,
    file,
    path,
    keepOdata: !hasExplicitProtocol(annotations),
    mcpPath: mcpPathOption ?? absolute
  }
}

const annotateLine = ({ name, mcpPath, keepOdata }) => {
  const protocols = keepOdata ? '@odata @mcp' : '@mcp'
  return `annotate ${name} with ${protocols}${mcpPath ? `: '${mcpPath}'` : ''};`
}

const isAnnotated = (masked, name) =>
  new RegExp(String.raw`annotate\s+${escapeRe(name)}\s+with\b[^;]*@mcp\b`).test(masked)

const usingLine = (file) => `using from '${indexImportPath(MCP_FILE, file)}';`

/** Insère le `using` après le dernier `using` existant (sinon après l'en-tête). */
function insertUsing(text, using) {
  const usings = [...maskComments(text).matchAll(/^using\b[^\n]*\n/gm)]
  const last = usings[usings.length - 1]
  const at = last ? last.index + last[0].length : text.length
  const before = text.slice(0, at)
  const separator = before === '' || before.endsWith('\n') ? '' : '\n'
  return `${before}${separator}${using}\n${text.slice(at)}`
}

/**
 * Contenu de srv/mcp.cds après ajout des `targets` ({ name, file, mcpPath? }) :
 * un `using from` par fichier de service et un `annotate … with @mcp` par service, sans doublon.
 */
function planMcpFile(existing, targets) {
  let text = existing ?? HEADER
  for (const target of targets) {
    const using = usingLine(target.file)
    if (!maskComments(text).includes(using)) text = insertUsing(text, using)
    if (!isAnnotated(maskComments(text), target.name)) {
      text = `${text.trimEnd()}\n${annotateLine(target)}\n`
    }
  }
  return text
}

/**
 * Endpoint MCP attendu : @mcp:'x' → /mcp/x, sinon @path, sinon nom du service
 * sans suffixe "Service" en kebab-case (convention des protocoles CAP).
 */
function mcpEndpoint({ name, path, mcpPath }) {
  const explicit = mcpPath ?? path
  if (explicit) return `${MCP_PREFIX}/${explicit.replace(/^\/+/, '')}`
  const short = name.split('.').pop()
  const base = short.replace(/Service$/, '') || short
  return `${MCP_PREFIX}/${splitWords(base).join('-').toLowerCase()}`
}

module.exports = { MCP_FILE, planMcpFile, mcpEndpoint, mcpTarget }
