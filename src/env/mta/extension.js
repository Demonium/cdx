const YAML = require('yaml')
const { CliError } = require('../../core/errors')
const { shortName } = require('./convention')
const { SIMPLE_SERVICES } = require('./options')

/** Ressources par défaut selon l'environnement : modest en dev, redondant en production. */
const SIZING = {
  dev: { memory: '256M', disk: '512M', instances: 1 },
  hybrid: { memory: '512M', disk: '1G', instances: 1 },
  qua: { memory: '512M', disk: '1G', instances: 1 },
  prod: { memory: '1G', disk: '1G', instances: 2 }
}
const APP_TYPES = new Set(['nodejs', 'approuter.nodejs'])
const DEPLOYER_SIZING = { memory: '256M', disk: '1G' }
const HEADER =
  ' Extension MTA générée par cdx : surcharges propres à l’environnement, aucun secret.'

const sizingFor = (profile) => SIZING[shortName(profile)] ?? SIZING.qua

/** Entrée d'une liste nommée (modules / resources), créée si absente — jamais dupliquée. */
function entryFor(doc, section, name) {
  let seq = doc.get(section, true)
  if (!YAML.isSeq(seq)) {
    seq = new YAML.YAMLSeq()
    doc.set(section, seq)
  }
  let item = seq.items.find((entry) => YAML.isMap(entry) && entry.get('name') === name)
  if (!item) {
    item = doc.createNode({ name })
    seq.add(item)
  }
  return item
}

/** Valeur par défaut (n'écrase jamais une surcharge existante) ou imposée par l'utilisateur. */
function put(doc, map, keys, value, authoritative = false) {
  if (value === undefined) return
  if (authoritative || !map.hasIn(keys)) map.setIn(keys, doc.createNode(value))
}

function addRoutes(doc, map, routes) {
  if (routes.length === 0) return
  if (!YAML.isSeq(map.getIn(['parameters', 'routes'], true))) {
    map.setIn(['parameters', 'routes'], doc.createNode([]))
  }
  const seq = map.getIn(['parameters', 'routes'], true)
  const known = seq.items.map((item) => (YAML.isMap(item) ? item.get('route') : item))
  routes
    .filter((route) => !known.includes(route))
    .forEach((r) => seq.add(doc.createNode({ route: r })))
}

function openDocument(base, spec, existing) {
  if (!existing) {
    const id = `${base.id}-${shortName(spec.profile)}`
    const doc = new YAML.Document({
      '_schema-version': base.schemaVersion,
      ID: id,
      extends: base.id
    })
    doc.commentBefore = HEADER
    return doc
  }
  const doc = YAML.parseDocument(existing)
  if (doc.errors.length > 0) {
    throw new CliError(`.mtaext illisible : ${doc.errors[0].message.split('\n')[0]}`)
  }
  if (doc.get('extends') !== base.id) {
    throw new CliError(
      `.mtaext invalide : extends "${doc.get('extends')}" ≠ ID du mta.yaml "${base.id}".`
    )
  }
  return doc
}

function overrideModules(doc, base, spec, options) {
  const size = sizingFor(spec.profile)
  const touched = []
  for (const module of base.modules) {
    const isApp = APP_TYPES.has(module.type)
    if (!isApp && module.type !== 'hdb') continue
    const entry = entryFor(doc, 'modules', module.name)
    const wanted = isApp ? size : DEPLOYER_SIZING
    put(
      doc,
      entry,
      ['parameters', 'memory'],
      options.memory ?? wanted.memory,
      Boolean(options.memory)
    )
    put(
      doc,
      entry,
      ['parameters', 'disk-quota'],
      options.disk ?? wanted.disk,
      Boolean(options.disk)
    )
    if (isApp) {
      const count = options.instances ?? size.instances
      put(doc, entry, ['parameters', 'instances'], count, options.instances !== undefined)
    }
    touched.push(module.name)
  }
  const target =
    base.modules.find((m) => m.type === 'approuter.nodejs') ??
    base.modules.find((m) => m.type === 'nodejs')
  if (options.routes.length > 0 && target) {
    addRoutes(doc, entryFor(doc, 'modules', target.name), options.routes)
  }
  return touched
}

/** Services BTP attendus par l'environnement : [{ service, plan }]. */
function expectedServices(spec, options) {
  const wanted = []
  if (['hana', 'hana-serverless'].includes(spec.database.kind)) {
    wanted.push({ service: 'hana', plan: 'hdi-shared' })
  }
  if (spec.auth.kind === 'xsuaa') {
    wanted.push({ service: 'xsuaa', plan: spec.auth.xsuaa.plan ?? 'application' })
  }
  if (spec.auth.kind === 'ias') wanted.push({ service: 'identity', plan: 'application' })
  options.btpServices.forEach((name) => wanted.push({ service: name, plan: SIMPLE_SERVICES[name] }))
  return wanted
}

function overrideResources(doc, base, wanted, warnings) {
  const touched = []
  for (const { service, plan } of wanted) {
    const matches = base.resources.filter((resource) => resource.service === service)
    if (matches.length === 0)
      warnings.push(
        `Service BTP "${service}" attendu mais absent de mta.yaml (ressource à ajouter).`
      )
    for (const resource of matches) {
      put(doc, entryFor(doc, 'resources', resource.name), ['parameters', 'service-plan'], plan)
      touched.push(resource.name)
    }
  }
  return touched
}

/**
 * Construit (ou complète) le texte d'un .mtaext d'environnement à partir de `mta.yaml`.
 * Additif et idempotent : commentaires, clés personnalisées et surcharges existantes sont conservés.
 */
function buildExtension({ base, spec, options, existing = null }) {
  const doc = openDocument(base, spec, existing)
  const warnings = []
  const wanted = expectedServices(spec, options)
  const modules = overrideModules(doc, base, spec, options)
  const resources = overrideResources(doc, base, wanted, warnings)
  Object.entries(options.params).forEach(([key, value]) =>
    put(doc, doc.contents, ['parameters', key], value, true)
  )
  return {
    text: doc.toString({ lineWidth: 0 }),
    id: doc.get('ID'),
    modules,
    resources,
    services: wanted.map(({ service, plan }) => `${service} (${plan})`),
    warnings
  }
}

module.exports = { buildExtension, sizingFor }
