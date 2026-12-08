const path = require('node:path')
const { render } = require('../core/templates')
const { upsertFile } = require('../gen/markers')
const { describeAction, addHandlerActions, addHandlerCrud } = require('../gen/actions')
const { serviceLayout, upsertServiceCds } = require('../gen/srvCds')
const { ensureIndexChain } = require('../gen/indexChain')
const { normalize, splitWords } = require('../core/names')
const { CliError } = require('../core/errors')
const { assertIdentifier } = require('../core/validate')

const SERVICE_PATH_RE = /^srv(\/[A-Za-z0-9_-]+)*$/

const relativeRequire = (fromDir, target) => {
  const rel = path.posix.relative(fromDir, target)
  return rel.startsWith('.') ? rel : `./${rel}`
}

/** srv/<service-sans-suffixe> : CatalogService → srv/catalog. */
function defaultServicePath(serviceName) {
  const base = serviceName.replace(/Service$/, '') || serviceName
  return `srv/${splitWords(base).join('-').toLowerCase()}`
}

/** Un dossier et un service par entité : training.catalog + Products → srv/catalog/products, ProductsService. */
function serviceDefaults(meta, opts) {
  const segment = normalize(meta.namespace.split('.').pop() || 'app').kebab
  const entity = normalize(meta.entityName)
  const fallback = opts.service
    ? defaultServicePath(opts.service)
    : `srv/${segment}/${entity.pluralKebab}`
  const servicePath = opts.servicePath ?? fallback
  if (!SERVICE_PATH_RE.test(servicePath)) {
    throw new CliError(`--service-path invalide : "${servicePath}" (ex. srv/orders)`)
  }
  return {
    serviceName: assertIdentifier(opts.service ?? `${entity.plural}Service`, '--service'),
    servicePath
  }
}

/** Chemins relatifs du conteneur et de l'adaptateur d'erreurs depuis le dossier du handler. */
function handlerImports(dir, lang) {
  const adapterPath = relativeRequire(dir, 'src/adapters/CapErrorAdapter')
  return {
    containerPath: relativeRequire(dir, 'src/container'),
    adapterImport:
      lang === 'ts'
        ? `import CapErrorAdapter from '${adapterPath}'`
        : `const CapErrorAdapter = require('${adapterPath}')`
  }
}

/** Expose l'entité dans un service CAP : fichier .cds, handler .js, import dans srv/index.cds. */
async function exposeEntity(ctx, meta, actions, crud = []) {
  const { writer, opts } = ctx
  const { serviceName, servicePath } = serviceDefaults(meta, opts)
  const infos = actions.map((action) => describeAction(action, meta))
  const { lang } = ctx
  const layout = serviceLayout({ servicePath, serviceName, cdsFile: opts.serviceFile, lang })
  await upsertServiceCds(writer, {
    meta,
    infos,
    serviceName,
    servicePath,
    cdsFile: opts.serviceFile
  })
  const { containerPath, adapterImport } = handlerImports(layout.dir, lang)
  await upsertFile(
    writer,
    layout.jsFile,
    () => render('handler', { serviceName, containerPath, lang }),
    (content) =>
      addHandlerCrud(
        addHandlerActions(content, meta, infos, adapterImport),
        meta,
        crud,
        adapterImport
      )
  )
  await ensureIndexChain(writer, layout.cdsFile, 'srv')
  return { serviceName, ...layout }
}

module.exports = { exposeEntity, serviceDefaults, defaultServicePath, handlerImports }
