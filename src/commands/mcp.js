const { CliError } = require('../core/errors')
const { assertCapProject } = require('../core/project')
const { assertIdentifier, parseList } = require('../core/validate')
const { compileCds } = require('../core/cdsRunner')
const { loadModel, listEntities, sourceFile } = require('../cds/model')
const { upsertServiceCds, serviceLayout } = require('../gen/srvCds')
const { ensureIndexChain } = require('../gen/indexChain')
const { MCP_FILE, planMcpFile, mcpEndpoint, mcpTarget } = require('../gen/mcpAnnotations')
const { chooseEntities, PROJECT_FILE } = require('./cdsService')
const { defaultServicePath } = require('./expose')

/** Plugin officiel CAP (protocole MCP), version testée avec cdx. */
const MCP_PLUGIN = '@cap-js/mcp'
const MCP_PLUGIN_RANGE = '^1.5.0'
const MCP_PATH_PATTERN = /^[a-z0-9][a-z0-9-]*$/

const annotationsOf = (def = {}) =>
  Object.fromEntries(Object.entries(def).filter(([key]) => key.startsWith('@')))

/** Services CAP du projet (srv/**), avec leur fichier, leurs annotations et l'état @mcp. */
function listServices(csn) {
  return Object.entries(csn.definitions ?? {})
    .filter(([, def]) => def.kind === 'service' && PROJECT_FILE.test(sourceFile(def) ?? ''))
    .map(([name, def]) => ({
      name,
      file: sourceFile(def),
      annotations: annotationsOf(def),
      exposed: def['@mcp'] !== undefined && def['@mcp'] !== false
    }))
}

function resolveServices(services, requested) {
  return requested.map((token) => {
    const found = services.find((s) => s.name === token || s.name.split('.').pop() === token)
    if (!found) throw new CliError(`Service introuvable dans srv/ : ${token}`)
    return found
  })
}

/** --service, sinon sélection interactive, sinon (--yes) tous les services pas encore exposés. */
async function chooseServices(ctx, services) {
  const requested = parseList(ctx.opts.service)
  if (requested.length > 0) return resolveServices(services, requested)
  const candidates = services.filter((s) => !s.exposed)
  if (candidates.length === 0) return []
  if (!ctx.prompter.interactive && ctx.prompter.yes) return candidates
  const choices = candidates.map((s) => ({ name: `${s.name}   (${s.file})`, value: s.name }))
  const picked = await ctx.prompter.checkbox('Services à exposer via MCP :', choices)
  return resolveServices(services, picked)
}

/** `cdx add mcp <Nom>` : service de projections dédié aux agents IA (aucune couche src/). */
async function createDedicatedService(ctx, rawName, csn) {
  const serviceName = assertIdentifier(rawName, 'nom du service')
  const entities = listEntities(csn).filter((e) => PROJECT_FILE.test(e.file ?? ''))
  const chosen = await chooseEntities(ctx, entities)
  const servicePath = ctx.opts.servicePath ?? defaultServicePath(serviceName)
  for (const entity of chosen) {
    const meta = { namespace: entity.namespace, entityName: entity.name, source: entity.file }
    await upsertServiceCds(ctx.writer, { meta, infos: [], serviceName, servicePath })
  }
  const { cdsFile, route } = serviceLayout({ servicePath, serviceName })
  await ensureIndexChain(ctx.writer, cdsFile, 'srv')
  // service complété : ses annotations ; service créé : celles du gabarit (@path absolu seul)
  const existing = csn.definitions?.[serviceName]
  const annotations = existing ? annotationsOf(existing) : { '@path': `/${route}` }
  return { name: serviceName, file: cdsFile, annotations, exposed: Boolean(existing?.['@mcp']) }
}

function assertMcpPath(mcpPath, targets) {
  if (mcpPath === undefined) return
  if (!MCP_PATH_PATTERN.test(mcpPath)) {
    throw new CliError(`--mcp-path invalide : "${mcpPath}" (minuscules, chiffres, tirets).`)
  }
  if (targets.length !== 1) throw new CliError('--mcp-path exige un seul service cible.')
}

const sortedByKey = (object) =>
  Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)))

async function ensurePluginDependency(writer) {
  const pkg = JSON.parse(await writer.read('package.json'))
  if (pkg.dependencies?.[MCP_PLUGIN] || pkg.devDependencies?.[MCP_PLUGIN]) return
  const dependencies = sortedByKey({ ...pkg.dependencies, [MCP_PLUGIN]: MCP_PLUGIN_RANGE })
  await writer.write('package.json', JSON.stringify({ ...pkg, dependencies }, null, 2), {
    mode: 'edit'
  })
}

async function applyMcp(ctx, targets) {
  const existing = await ctx.writer.read(MCP_FILE)
  await ctx.writer.write(MCP_FILE, planMcpFile(existing, targets), {
    mode: existing === null ? 'create' : 'edit'
  })
  await ensureIndexChain(ctx.writer, MCP_FILE, 'srv')
  await ensurePluginDependency(ctx.writer)
  if (ctx.writer.dryRun) return
  const compiled = compileCds(ctx.root)
  if (!compiled.ok) throw new CliError(`Compilation CDS échouée :\n${compiled.output}`)
}

function report(ctx, targets, skipped) {
  ctx.out.title('cdx add mcp')
  ctx.writer.printSummary()
  skipped.forEach((s) => ctx.out.info(`${s.name} déjà exposé via MCP : ignoré.`))
  targets.forEach((t) => ctx.out.success(`${t.name} → ${mcpEndpoint(t)}`))
  if (targets.length === 0) return
  ctx.out.info('Lance "npm install" puis "DEBUG=mcp cds watch" : les logs [mcp] confirment')
  ctx.out.info('les endpoints, et Claude Code / OpenCode sont configurés automatiquement en local.')
  ctx.out.warn('Outil "query" : lecture de toutes les entités du service par l’agent IA —')
  ctx.out.warn('protège-le par @requires / @restrict avant tout déploiement.')
}

async function selectTargets(ctx, rawName, csn, services) {
  if (!rawName && services.length === 0) {
    throw new CliError(
      'Aucun service dans srv/ : crée-en un avec "cdx add mcp <Nom> --entities …".'
    )
  }
  const chosen = rawName
    ? [await createDedicatedService(ctx, rawName, csn)]
    : await chooseServices(ctx, services)
  const targets = chosen.filter((s) => !s.exposed)
  assertMcpPath(ctx.opts.mcpPath, targets)
  return targets.map((t) => mcpTarget(t, ctx.opts.mcpPath))
}

/**
 * `cdx add mcp [Nom]` : expose des services CAP via le protocole MCP (@cap-js/mcp).
 * Sans nom : annote des services existants. Avec nom : crée un service de projections dédié.
 * Les annotations vivent dans srv/mcp.cds (additif) ; tout est annulé si la compilation échoue.
 */
async function runAddMcp(ctx, rawName) {
  assertCapProject(ctx.root)
  const csn = await loadModel(ctx.root)
  const services = listServices(csn)
  let targets
  try {
    targets = await selectTargets(ctx, rawName, csn, services)
    if (targets.length > 0) await applyMcp(ctx, targets)
  } catch (error) {
    await ctx.writer.rollback()
    throw error
  }
  report(ctx, targets, rawName ? [] : services.filter((s) => s.exposed))
  return targets
}

module.exports = { runAddMcp, listServices }
