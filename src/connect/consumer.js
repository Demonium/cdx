const path = require('node:path')
const { CliError } = require('../core/errors')
const { splitWords } = require('../core/names')
const { render } = require('../core/templates')
const { assertIdentifier, parseList } = require('../core/validate')
const { loadCds } = require('../cds/model')
const { normalizeEntity } = require('../cds/normalize')
const { buildMeta } = require('../gen/entityMeta')
const { generateEntity } = require('../gen/generate')
const { pathsFor, layoutOf } = require('../gen/layout')
const { readManifest, saveManifest } = require('../gen/manifest')
const { insertAtMarker, withHandlerServices } = require('../gen/actions')
const { exposeEntity, handlerImports } = require('../commands/expose')
const { parseOperations } = require('../commands/crud')

const LAYERS = ['domain', 'repository', 'service']

/** ZSALES_SRV → ZsalesSrvService dans srv/zsales-srv (ou --consumer <Nom>). */
function consumerNames(serviceId, requested) {
  const words = serviceId
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  const derived = `${words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('')}Service`
  const serviceName =
    typeof requested === 'string'
      ? assertIdentifier(requested, 'nom du service consommateur')
      : derived
  const base = serviceName.replace(/Service$/, '') || serviceName
  return { serviceName, servicePath: `srv/${splitWords(base).join('-').toLowerCase()}` }
}

/** Modèle importé (cds.requires.<id>.model), chargé depuis la racine du projet. */
async function loadRemoteModel(root, model) {
  const cds = loadCds(root)
  const previous = cds.root
  cds.root = path.resolve(root)
  try {
    return await cds.load(path.resolve(root, model))
  } catch (error) {
    throw new CliError(`Modèle importé illisible (${model}) : ${error.message}`)
  } finally {
    cds.root = previous
  }
}

/** Entités de premier niveau du service distant (ZSALES_SRV.Orders → Orders). */
function remoteEntityNames(csn, serviceId) {
  const prefix = `${serviceId}.`
  const names = Object.entries(csn.definitions ?? {})
    .filter(([name, def]) => def.kind === 'entity' && name.startsWith(prefix))
    .map(([name]) => name.slice(prefix.length))
    .filter((name) => !name.includes('.'))
    .sort()
  if (names.length === 0) throw new CliError(`Aucune entité dans le service ${serviceId}.`)
  return names
}

/** --entities, sinon cases à cocher (toutes cochées), sinon toutes en non interactif. */
async function chooseRemoteEntities(ctx, available) {
  const requested = parseList(ctx.opts.entities)
  if (requested.length > 0) {
    const missing = requested.filter((name) => !available.includes(name))
    if (missing.length > 0) {
      throw new CliError(`Entités absentes du service : ${missing.join(', ')}.`)
    }
    return requested
  }
  if (!ctx.prompter.interactive) return available
  const choices = available.map((name) => ({ name, value: name, checked: true }))
  const picked = await ctx.prompter.checkbox('Entités distantes à exposer :', choices)
  if (picked.length === 0) throw new CliError('Aucune entité sélectionnée.')
  return picked
}

/** Lecture seule par défaut ; --crud (toutes) ou --crud create,update pour écrire dans SAP. */
function crudOperations(option) {
  if (option === undefined || option === false) return []
  return parseOperations(option === true ? undefined : option)
}

/** Deux entités ne peuvent partager une classe (src/<Classe>/…) : ex. Orders local et distant. */
function assertFreeClassName(manifest, normalized, lang) {
  const { fqn, className } = buildMeta(normalized, { lang })
  const clash = Object.entries(manifest.entities).find(
    ([other, entry]) => other !== fqn && entry.className === className
  )
  if (clash) {
    throw new CliError(
      `La classe ${className} existe déjà pour ${clash[0]} : exclue ${fqn} avec --entities.`
    )
  }
}

/** Import de la classe de domaine cible, après les imports existants (rien si déjà présent). */
function withDomainImport(content, lang, className, specifier) {
  if (content.includes(`'${specifier}'`)) return content
  const statement =
    lang === 'ts'
      ? `import ${className} from '${specifier}'`
      : `const ${className} = require('${specifier}')`
  const lines = content.split('\n')
  const firstCode = lines.findIndex((line) => /^(export\s+)?(default\s+)?class\s/.test(line))
  const header = lines.slice(0, firstCode === -1 ? lines.length : firstCode)
  const lastImport = header.reduce(
    (last, line, index) => (/^(import\s|const\s.+=\s*require\()/.test(line) ? index : last),
    -1
  )
  lines.splice(lastImport + 1, 0, statement)
  return lines.join('\n')
}

/** Chemin relatif (sans extension) du service vers le domaine de la classe cible. */
function domainSpecifier(fromFile, targetMeta, layout) {
  const target = pathsFor(targetMeta, layout).domain.replace(/\.(js|ts)$/, '')
  const relative = path.posix.relative(path.posix.dirname(fromFile), target)
  return relative.startsWith('.') ? relative : `./${relative}`
}

/** Navigation `get<Classe><Nav>(id)` ; la classe cible est importée si elle est générée. */
function addNavigation(content, meta, association, generated, layout) {
  const target = generated.get(association.target)
  const view = { ...meta, ...association, targetImported: Boolean(target) }
  let next = content
  if (target && target.className !== meta.className) {
    const specifier = domainSpecifier(pathsFor(meta, layout).service, target, layout)
    next = withDomainImport(next, meta.lang, target.className, specifier)
  }
  return insertAtMarker(next, 'actions', render('service-remote-navigation', view)).content
}

/**
 * Service applicatif : `query<Entités>(query)` et une méthode par association
 * (fichier personnalisable : ajouts seulement, jamais de doublon).
 */
async function addServiceMethods(ctx, meta, generated) {
  const layout = layoutOf(ctx.manifest)
  const file = pathsFor(meta, layout).service
  const content = await ctx.writer.read(file)
  if (content === null) return
  let next = content
  if (!next.includes(`query${meta.classPlural}(`)) {
    next = insertAtMarker(next, 'actions', render('service-remote-query', meta)).content
  }
  for (const association of meta.associations) {
    if (next.includes(`get${meta.className}${association.nav}(`)) continue
    next = addNavigation(next, meta, association, generated, layout)
  }
  if (next !== content) await ctx.writer.write(file, next, { mode: 'edit' })
}

/** Classes générées (cet import + manifeste), par entité : cibles importables des navigations. */
function generatedClasses(ctx, csn, serviceId, entities) {
  const classes = new Map()
  for (const [fqn, entry] of Object.entries(ctx.manifest.entities)) {
    classes.set(fqn, { className: entry.className, lang: ctx.lang })
  }
  for (const name of entities) {
    const fqn = `${serviceId}.${name}`
    classes.set(fqn, buildMeta(normalizeEntity(csn, fqn), { lang: ctx.lang }))
  }
  return classes
}

/** Handler READ : requête OData → service applicatif → repository → service SAP distant. */
async function addReadHandler(ctx, layout, meta) {
  const content = await ctx.writer.read(layout.jsFile)
  if (content === null || content.includes(`read${meta.classPlural}Handler`)) return
  const { adapterImport } = handlerImports(layout.dir, ctx.lang)
  const withServices = withHandlerServices(content, meta, adapterImport)
  const next = insertAtMarker(withServices, 'handlers', render('handler-remote-read', meta)).content
  await ctx.writer.write(layout.jsFile, next, { mode: 'edit' })
}

/**
 * Service CAP consommateur, dans l'architecture du projet : pour chaque entité distante,
 * domaine + repository + service applicatif (src/<Classe>/), le repository recevant le service
 * distant (cds.connect.to) à la place de `db` ; puis exposition (.cds + handler + index.cds).
 */
async function generateConsumer(ctx, serviceId, model) {
  const csn = await loadRemoteModel(ctx.root, model)
  const entities = await chooseRemoteEntities(ctx, remoteEntityNames(csn, serviceId))
  const { serviceName, servicePath } = consumerNames(serviceId, ctx.opts.consumer)
  const crud = crudOperations(ctx.opts.crud)
  ctx.manifest = ctx.manifest ?? (await readManifest(ctx.root))
  const scoped = { ...ctx, opts: { ...ctx.opts, service: serviceName, servicePath } }
  const generated = generatedClasses(ctx, csn, serviceId, entities)
  let layout
  for (const name of entities) {
    const normalized = normalizeEntity(csn, `${serviceId}.${name}`)
    assertFreeClassName(ctx.manifest, normalized, ctx.lang)
    const { meta } = await generateEntity(ctx, normalized, {
      parts: LAYERS,
      crud,
      withTests: ctx.opts.tests !== false,
      remote: serviceId
    })
    await addServiceMethods(ctx, meta, generated)
    layout = await exposeEntity(scoped, meta, [], crud)
    await addReadHandler(ctx, layout, meta)
  }
  await saveManifest(ctx.writer, ctx.manifest)
  return { serviceName, cdsFile: layout.cdsFile, handlerFile: layout.jsFile, entities, crud }
}

module.exports = { generateConsumer, consumerNames, chooseRemoteEntities, crudOperations }
