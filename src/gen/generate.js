const { render } = require('../core/templates')
const { literal } = require('../cds/typemap')
const { buildMeta } = require('./entityMeta')
const { recordEntity } = require('./manifest')
const { upsertFile } = require('./markers')
const {
  describeAction,
  addDomainActions,
  addServiceActions,
  addDomainTests,
  addServiceTests,
  addDomainCrud,
  addServiceCrud,
  addServiceCrudTests
} = require('./actions')
const { writeScaffold } = require('./scaffold')
const { writeDataCsv } = require('./dataCsv')
const { LAYERED, layoutOf, pathsFor, importsFor } = require('./layout')
const { refreshTypes } = require('./typer')

const PART_DEPENDENCIES = {
  domain: ['domain'],
  repository: ['repository'],
  service: ['domain', 'repository', 'service'],
  tests: ['domain', 'tests']
}

/**
 * Entité servie par un service distant (cds.requires.<remote>) plutôt que par la base :
 * explicite, sinon celui déjà enregistré au manifeste (une synchronisation ne le perd pas).
 */
function withRemote(meta, manifest, remote) {
  const id = remote ?? manifest.entities[meta.fqn]?.remote
  return id ? { ...meta, remote: id } : meta
}

/** Étend les parties demandées avec leurs dépendances (service → domain + repository). */
function expandParts(parts) {
  return new Set(parts.flatMap((part) => PART_DEPENDENCIES[part] ?? [part]))
}

/** Index d'une entité (dossiers par entité) : n'exporte que les parties réellement présentes. */
function entityIndexContext(meta, components) {
  return {
    className: meta.className,
    lang: meta.lang ?? 'js',
    hasDomain: components.includes('domain'),
    hasRepository: components.includes('repository'),
    hasService: components.includes('service')
  }
}

/** Dépendances d'exécution requises par le code généré (rows ↔ classes). */
const RUNTIME_DEPENDENCIES = { 'class-transformer': '^0.5.1' }

const sortedByKey = (object) =>
  Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)))

/** Ajoute à package.json les dépendances d'exécution manquantes (idempotent, sans toucher au reste). */
async function ensureRuntimeDependencies(writer) {
  const before = await writer.read('package.json')
  if (before === null) return
  const pkg = JSON.parse(before)
  const declared = { ...pkg.dependencies, ...pkg.devDependencies }
  const missing = Object.entries(RUNTIME_DEPENDENCIES).filter(([name]) => !(name in declared))
  if (missing.length === 0) return
  const dependencies = sortedByKey({ ...pkg.dependencies, ...Object.fromEntries(missing) })
  const after =
    JSON.stringify({ ...pkg, dependencies }, null, 2) + (before.endsWith('\n') ? '\n' : '')
  await writer.write('package.json', after, { mode: 'edit' })
}

/** Écrit les fichiers 100 % générés d'une entité (remplaçables à chaque synchronisation). */
async function writeGeneratedFiles(writer, meta, layout = LAYERED, components = []) {
  const paths = pathsFor(meta, layout)
  const opts = { mode: 'generated' }
  await writer.write(paths.metadata, JSON.stringify(meta.metadata, null, 2), opts)
  await writer.write(paths.domainGenerated, render('domain-generated', meta), opts)
  await writer.write(paths.repositoryGenerated, render('repository-generated', meta), opts)
  const files = [paths.metadata, paths.domainGenerated, paths.repositoryGenerated]
  if (paths.index && components.length > 0) {
    await writer.write(
      paths.index,
      render('entity-index', entityIndexContext(meta, components)),
      opts
    )
    files.push(paths.index)
  }
  return files
}

function sampleValue(field) {
  if (field.name === 'stock') return 5
  if (field.name === 'active') return true
  const kind = field.cdsType
  if (/Int|Integer|Double|Decimal/.test(kind)) return 1
  if (kind === 'cds.Boolean') return true
  return field.name === 'ID' ? '11111111-1111-1111-1111-111111111111' : `${field.name}-1`
}

/** Jeu de données d'exemple pour les tests générés. */
function sampleOf(meta) {
  const scalars = meta.fields.filter(
    (f) => f.kind === 'scalar' && f.origin !== 'managed' && !f.virtual
  )
  const entries = scalars.map((f) => `${f.name}: ${literal(sampleValue(f))}`)
  const key = scalars.find((f) => f.name === meta.keyName)
  return {
    sample: `{ ${entries.join(', ')} }`,
    keySample: literal(key ? sampleValue(key) : 'id-1')
  }
}

function testContext(meta) {
  return { ...meta, ...sampleOf(meta), hasAvailability: meta.hasActive && meta.hasStock }
}

/** Fichiers personnalisables : créés une fois, enrichis de façon additive, jamais remplacés. */
async function writeCustomFiles(writer, meta, parts, infos, crud, layout) {
  const paths = pathsFor(meta, layout)
  const imports = importsFor(meta.className, layout, meta.lang)
  const files = []
  const ctx = { ...meta, imports, hasAvailability: meta.hasActive && meta.hasStock }
  if (parts.has('domain')) {
    await upsertFile(
      writer,
      paths.domain,
      () => render('domain', ctx),
      (c) => addDomainCrud(addDomainActions(c, infos, imports), crud, imports)
    )
    files.push(paths.domain)
  }
  if (parts.has('repository')) {
    await writer.write(paths.repository, render('repository', ctx))
    files.push(paths.repository)
  }
  if (parts.has('service')) {
    await upsertFile(
      writer,
      paths.service,
      () => render('service', ctx),
      (c) => addServiceCrud(addServiceActions(c, infos), meta, crud)
    )
    files.push(paths.service)
  }
  return files
}

async function writeTests(writer, meta, infos, crud, layout) {
  const paths = pathsFor(meta, layout)
  const imports = importsFor(meta.className, layout, meta.lang)
  const context = { ...testContext(meta), imports }
  await upsertFile(
    writer,
    paths.testDomain,
    () => render('test-domain', context),
    (c) => addDomainTests(c, infos, imports)
  )
  await upsertFile(
    writer,
    paths.testService,
    () => render('test-service', context),
    (c) => addServiceCrudTests(addServiceTests(c, infos), meta, crud)
  )
  return [paths.testDomain, paths.testService]
}

/**
 * Génère (ou complète) les classes d'une entité CDS et met à jour le manifeste en mémoire.
 * Retourne { meta, generatedFiles, customFiles }.
 */
async function generateEntity(
  ctx,
  normalized,
  { parts, actions = [], crud = [], withTests = true, remote }
) {
  const { writer, manifest, numericStrategy } = ctx
  const layout = layoutOf(manifest)
  const expanded = expandParts(parts)
  const meta = withRemote(
    buildMeta(normalized, { numericStrategy, lang: ctx.lang }),
    manifest,
    remote
  )
  manifest.language = ctx.lang
  const infos = actions.map((action) => describeAction(action, meta))
  const known = manifest.entities[meta.fqn]?.components ?? []
  const components = [...new Set([...known, ...expanded])].filter((part) => part !== 'tests')
  await ensureRuntimeDependencies(writer)
  const generatedFiles = await writeGeneratedFiles(writer, meta, layout, components)
  const customFiles = await writeCustomFiles(writer, meta, expanded, infos, crud, layout)
  // entité distante : ni table ni données d'exemple dans db/data
  if (!meta.remote) customFiles.push(await writeDataCsv(writer, meta))
  if (withTests && expanded.has('service'))
    customFiles.push(...(await writeTests(writer, meta, infos, crud, layout)))
  recordEntity(manifest, meta, {
    generatedFiles,
    customFiles,
    components: [...expanded].filter((part) => part !== 'tests')
  })
  await writeScaffold(writer, manifest)
  if (ctx.lang === 'ts' && !writer.dryRun) refreshTypes(ctx.root, ctx.out)
  return { meta, generatedFiles, customFiles }
}

module.exports = {
  generateEntity,
  withRemote,
  entityIndexContext,
  writeGeneratedFiles,
  expandParts,
  pathsFor,
  sampleOf,
  describeAction
}
