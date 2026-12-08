const { CliError } = require('../core/errors')
const { assertIdentifier } = require('../core/validate')
const { maskComments, appendBlock, matchingBrace } = require('../cds/cdsEdit')
const { serviceLayout } = require('../gen/srvCds')
const { serviceDefaults } = require('./expose')

const SERVICE_MODE = 'service'

/**
 * Cible d'une entité déclarée directement dans un service CAP (`--without-schema`) :
 * le nom du service sert de namespace (`HeysService.Heys`), rien n'est écrit sous db/.
 */
async function serviceTarget(ctx, names) {
  if (ctx.opts.schema) {
    throw new CliError('--without-schema et --schema s’excluent : l’entité n’est pas dans db/.')
  }
  const serviceName = assertIdentifier(ctx.opts.service ?? `${names.plural}Service`, '--service')
  // fixé pour que l'exposition (exposeEntity) retombe sur le même fichier
  ctx.opts.service = serviceName
  const { servicePath } = serviceDefaults(
    { namespace: serviceName, entityName: names.plural },
    ctx.opts
  )
  const layout = serviceLayout({
    servicePath,
    serviceName,
    cdsFile: ctx.opts.serviceFile,
    lang: ctx.lang
  })
  const existing = await ctx.writer.read(layout.cdsFile)
  return {
    file: layout.cdsFile,
    namespace: serviceName,
    mode: SERVICE_MODE,
    route: layout.route,
    existing
  }
}

const indent = (block) =>
  block
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n')

/** Insère `block` dans le `service <nom> { … }` du fichier, ou ajoute le service s'il manque. */
function insertInService(text, target, block) {
  // `;` final : l'exposition y rattache les `actions { … }` (comme pour une projection)
  const body = `${indent(block)};`
  const masked = maskComments(text)
  const service = masked.match(new RegExp(`\\bservice\\s+${target.namespace}\\b[^{;]*\\{`))
  if (!service) {
    return appendBlock(text, `@path: '/${target.route}'\nservice ${target.namespace} {\n${body}\n}`)
  }
  const close = matchingBrace(text, service.index + service[0].length - 1)
  if (close === -1) {
    throw new CliError(`Service ${target.namespace} : accolades non appariées.`)
  }
  return `${text.slice(0, close).trimEnd()}\n\n${body}\n${text.slice(close)}`
}

module.exports = { SERVICE_MODE, serviceTarget, insertInService }
