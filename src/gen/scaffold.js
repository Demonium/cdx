const { render } = require('../core/templates')
const { layoutOf, importsFor, keepDirsFor } = require('./layout')
const { extensionOf } = require('./language')

/** Fichiers communs (jamais écrasés sans --force) : erreurs, adaptateur CAP, container. */
async function writeScaffold(writer, manifest) {
  const { lang } = writer
  const x = extensionOf(lang)
  await writer.write(`src/errors/BusinessError.${x}`, render('business-error', { lang }))
  await writer.write(`src/adapters/CapErrorAdapter.${x}`, render('cap-error-adapter', { lang }))
  await writer.write(`src/container.${x}`, render('container', { lang }))
  await writeSharedGenerated(writer, manifest)
}

async function writeKeepFiles(writer, layout) {
  for (const dir of keepDirsFor(layout)) await writer.write(`${dir}/.gitkeep`, '')
}

const camelOf = (name) => name.charAt(0).toLowerCase() + name.slice(1)

/** ZSALES_SRV → remoteZsalesSrv : variable du service distant dans container.generated. */
function remoteVariable(id) {
  const words = id
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  return `remote${words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('')}`
}

/** Source de données de chaque repository : `db`, ou le service distant de l'entité. */
function dataSources(entities) {
  const remotes = [...new Set(entities.map((e) => e.remote).filter(Boolean))].sort()
  return {
    entities: entities.map((e) => ({
      ...e,
      dataSource: e.remote ? remoteVariable(e.remote) : 'db'
    })),
    remotes: remotes.map((id) => ({ id, variable: remoteVariable(id) })),
    usesDb: entities.some((e) => !e.remote)
  }
}

/** Fichiers générés partagés : index et container.generated, dérivés du manifeste. */
async function writeSharedGenerated(writer, manifest) {
  const { lang } = writer
  const x = extensionOf(lang)
  const layout = layoutOf(manifest)
  const entities = Object.values(manifest.entities)
    .map((entity) => ({
      ...entity,
      classCamel: camelOf(entity.className),
      imports: importsFor(entity.className, layout, lang)
    }))
    .sort((a, b) => a.className.localeCompare(b.className))
  const withService = entities.filter((entity) => entity.components.includes('service'))
  await writer.write(`src/generated/index.${x}`, render('generated-index', { entities, lang }), {
    mode: 'generated'
  })
  await writer.write(
    `src/generated/container.generated.${x}`,
    render('container-generated', { ...dataSources(withService), lang }),
    { mode: 'generated' }
  )
}

module.exports = { writeScaffold, writeKeepFiles, writeSharedGenerated, remoteVariable }
