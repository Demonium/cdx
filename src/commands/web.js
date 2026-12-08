const path = require('node:path')
const { CliError } = require('../core/errors')
const { splitWords } = require('../core/names')
const { assertCapProject, readJson } = require('../core/project')
const { parseList } = require('../core/validate')
const { render } = require('../core/templates')
const { compileCds } = require('../core/cdsRunner')
const { loadWebModel, humanize } = require('../web/model')
const { renderAnnotations } = require('../web/annotations')
const { buildManifest, mergeManifest, appIdFor } = require('../web/manifest')
const { ensureIndexChain } = require('../gen/indexChain')

const CUSTOM_STUB = [
  '// Surcharges et annotations personnalisées (jamais écrasé par cdx web).',
  '// Exemple : annotate MyService.Products with @UI.LineItem: [ ... ];',
  ''
].join(String.fromCharCode(10))

/** `CatalogService` → `catalog` (dossier de l'app). */
const appDirName = (serviceName) =>
  splitWords(serviceName.replace(/Service$/, '') || serviceName)
    .join('-')
    .toLowerCase()

async function writeManifest(writer, file, generated) {
  const existing = await writer.read(file)
  const manifest = existing === null ? generated : mergeManifest(JSON.parse(existing), generated)
  await writer.write(file, JSON.stringify(manifest, null, 2), {
    mode: existing === null ? 'create' : 'edit'
  })
}

/** Génère ou met à jour l'app Fiori elements d'un service : annotations, webapp, index.cds. */
async function writeServiceApp(ctx, service, packageName) {
  const { writer, opts } = ctx
  const dirName = appDirName(service.name)
  const dir = `app/${dirName}`
  const appId = appIdFor(packageName, dirName)
  const title = humanize(service.name.replace(/Service$/, '') || service.name)
  const context = { appId, title, service: service.name }
  await writer.write(
    `${dir}/annotations.cds`,
    renderAnnotations(service, { draft: opts.draft !== false }),
    { mode: 'generated' }
  )
  await writer.write(`${dir}/annotations.custom.cds`, CUSTOM_STUB)
  const manifest = buildManifest({
    appId,
    uri: service.uri,
    entities: service.entities,
    ui5Version: opts.ui5Version
  })
  await writeManifest(writer, `${dir}/webapp/manifest.json`, manifest)
  await writer.write(`${dir}/webapp/Component.js`, render('web-component', context))
  await writer.write(`${dir}/webapp/index.html`, render('web-index-html', context))
  await writer.write(`${dir}/webapp/i18n/i18n.properties`, render('web-i18n', context))
  await ensureIndexChain(writer, `${dir}/annotations.cds`, 'app')
  await ensureIndexChain(writer, `${dir}/annotations.custom.cds`, 'app')
  return { dir, appId, entities: service.entities.map((entity) => entity.name) }
}

/**
 * `cdx web generate|update` : une app Fiori elements (OData V4) par service CAP,
 * pilotée par des annotations générées depuis le schéma. `update --check` échoue si l'UI
 * n'est plus alignée sur les services / le schéma.
 */
async function runWeb(ctx, command) {
  assertCapProject(ctx.root)
  const services = await loadWebModel(ctx.root, parseList(ctx.opts.service))
  if (services.length === 0) {
    throw new CliError('Aucun service avec entités dans srv/ : crée-en un avec "g cds-service".')
  }
  const packageName = readJson(path.join(ctx.root, 'package.json'), {}).name
  const apps = []
  try {
    for (const service of services) apps.push(await writeServiceApp(ctx, service, packageName))
    if (!ctx.writer.dryRun) {
      const compiled = compileCds(ctx.root)
      if (!compiled.ok) throw new CliError(`Compilation CDS échouée :\n${compiled.output}`)
    }
  } catch (error) {
    await ctx.writer.rollback()
    throw error
  }
  ctx.out.title(`cdx web ${command}`)
  ctx.writer.printSummary()
  if (ctx.opts.check && ctx.writer.hasChanges()) {
    throw new CliError('UI désalignée des services / du schéma — lance "cdx web update".')
  }
  apps.forEach((app) => {
    ctx.out.success(`${app.dir} (${app.appId}) : ${app.entities.join(', ')}`)
    ctx.out.info(
      `   → http://localhost:4004/${path.posix.basename(app.dir)}/webapp/index.html (après cds watch)`
    )
  })
  if (
    !ctx.writer.dryRun &&
    ctx.writer.results.some((r) => r.path === 'app/index.cds' && r.status === 'created')
  ) {
    ctx.out.warn(
      'Le dossier app/ vient d’être créé : redémarre "cds watch" pour qu’il charge les annotations UI.'
    )
  }
  return apps
}

module.exports = { runWeb, writeServiceApp, appDirName }
