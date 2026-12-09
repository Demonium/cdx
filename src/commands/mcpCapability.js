const { CliError } = require('../core/errors')
const { assertCapProject } = require('../core/project')
const { assertIdentifier, parseList } = require('../core/validate')
const { compileCds } = require('../core/cdsRunner')
const { render } = require('../core/templates')
const { loadModel } = require('../cds/model')
const { describeAction, addServiceSearch, addSearchTest } = require('../gen/actions')
const { readManifest } = require('../gen/manifest')
const { layoutOf, pathsFor } = require('../gen/layout')
const { upsertFile } = require('../gen/markers')
const { serviceLayout } = require('../gen/srvCds')
const {
  keysOf,
  singleKey,
  eligibleColumns,
  pickColumns,
  declaration,
  addToService,
  addHandlerUnboundAction
} = require('../gen/unboundAction')
const { listServices, parseParams } = require('./action')
const { generateFromEntity } = require('./fromEntity')
const { handlerImports } = require('./expose')
const { chooseBaseEntity, chooseReturns, ensureExposed } = require('./returns')

const shortName = (name) => name.split('.').pop()
const isMcp = (csn, name) => {
  const value = csn.definitions[name]?.['@mcp']
  return value !== undefined && value !== false
}

/** Service MCP cible : --service, sinon le seul exposé, sinon choix (obligatoire si plusieurs). */
async function chooseMcpService(ctx, csn) {
  const services = listServices(csn)
  const exposed = services.filter((s) => isMcp(csn, s.name))
  const wanted = ctx.opts.service
  if (wanted) {
    const found = services.find((s) => s.name === wanted || shortName(s.name) === wanted)
    if (!found) throw new CliError(`Service "${wanted}" introuvable dans srv/.`)
    if (!isMcp(csn, found.name)) {
      throw new CliError(
        `${found.name} n’est pas exposé en MCP : lance "cdx add mcp --service ${found.name}".`
      )
    }
    return found
  }
  if (exposed.length === 0) {
    throw new CliError('Aucun service exposé en MCP : lance d’abord "cdx add mcp".')
  }
  if (exposed.length === 1) return exposed[0]
  const choices = exposed.map((s) => ({ name: `${s.name}   (${s.file})`, value: s.name }))
  const name = await ctx.prompter.select('Service MCP cible :', choices)
  return exposed.find((s) => s.name === name)
}

/** Description = description de l'outil vue par l'agent IA : demandée si absente. */
async function resolveDescription(ctx) {
  if (ctx.opts.description) return ctx.opts.description
  if (!ctx.prompter.interactive) return undefined
  const answer = await ctx.prompter.input('Description de la capacité (lue par l’agent IA) :', '')
  return answer.trim() || undefined
}

/** Colonnes de l'entité en paramètres : --fields, sinon choix interactif (si rien n'est imposé). */
async function chooseColumns(ctx, entityName, definition, options = {}) {
  const requested = parseList(ctx.opts.fields)
  if (requested.length > 0) return pickColumns(entityName, definition, requested, options)
  if (!ctx.prompter.interactive || ctx.opts.params) return []
  const choices = eligibleColumns(definition, options).map((c) => ({
    name: `${c.name}   (${c.cds}${c.notNull ? ' not null' : ''})`,
    value: c.name
  }))
  if (choices.length === 0) return []
  const picked = await ctx.prompter.checkbox(
    `Colonnes de ${entityName} à passer en paramètres :`,
    choices
  )
  return pickColumns(entityName, definition, picked, options)
}

/**
 * Recherche : `--search`, ou d'office en interactif quand l'entité n'a pas une clé unique
 * (aucune action sur une ligne n'y est possible).
 */
function isSearch(ctx, entityName, definition) {
  if (ctx.opts.search) return true
  const count = keysOf(definition).length
  if (count === 1 || !ctx.prompter.interactive) return false
  ctx.out.info(`${entityName} a ${count} clés : capacité de recherche par colonnes.`)
  return true
}

/** Critères = colonnes de l'entité (clés comprises) ; le résultat est une liste de cette entité. */
async function planSearch(ctx, entity, definition) {
  if (ctx.opts.params) {
    throw new CliError(
      'Recherche : --params est refusé, les critères sont des colonnes (--fields).'
    )
  }
  if (ctx.opts.returns && !['entity', entity.name].includes(ctx.opts.returns)) {
    throw new CliError(
      `Recherche : le résultat est une liste de ${entity.name} (pas de --returns).`
    )
  }
  const params = await chooseColumns(ctx, entity.name, definition, { withKeys: true })
  if (params.length === 0) {
    throw new CliError('Recherche : choisis au moins une colonne (--fields ou --interactive).')
  }
  return { search: true, key: null, params, returns: entity }
}

/** Action sur une ligne : clé en premier paramètre, puis colonnes et paramètres libres. */
async function planRowAction(ctx, csn, service, entity, definition, custom) {
  const key = singleKey(entity.name, definition)
  const columns = await chooseColumns(ctx, entity.name, definition)
  const params = mergeParams(key, columns, custom)
  const returns = await chooseReturns(ctx, csn, service, entity)
  return { search: false, key, params, returns }
}

/** Colonnes puis paramètres libres, sans doublon ni collision avec la clé. */
function mergeParams(key, columns, custom) {
  const params = [...columns, ...custom]
  const names = [key.name, ...params.map((param) => param.name)]
  const duplicate = names.find((n, index) => names.indexOf(n) !== index)
  if (duplicate) throw new CliError(`Paramètre "${duplicate}" déclaré deux fois.`)
  return params
}

/** Vérifie et rassemble tout ce qu'il faut avant d'écrire quoi que ce soit. */
async function plan(ctx, rawName) {
  const name = assertIdentifier(rawName, 'capacité')
  const custom = parseParams(ctx.opts.params)
  const csn = await loadModel(ctx.root)
  const service = await chooseMcpService(ctx, csn)
  if (csn.definitions[`${service.name}.${name}`]) {
    throw new CliError(`${service.name}.${name} existe déjà : choisis un autre nom.`)
  }
  const entity = await chooseBaseEntity(ctx, csn, service)
  // entité pas encore exposée : clé et colonnes lues sur l'entité du schéma
  const definition =
    csn.definitions[entity.exposed ? `${service.name}.${entity.name}` : entity.target]
  const shape = isSearch(ctx, entity.name, definition)
    ? await planSearch(ctx, entity, definition)
    : await planRowAction(ctx, csn, service, entity, definition, custom)
  const description = await resolveDescription(ctx)
  return { name, service, entity, description, ...shape }
}

async function writeCds(writer, p) {
  const block = declaration({
    action: p.name,
    description: p.description,
    key: p.key,
    params: p.params,
    returns: p.returns ? `${p.search ? 'array of ' : ''}${p.returns.name}` : ''
  })
  const text = await writer.read(p.service.file)
  await writer.write(p.service.file, addToService(text, shortName(p.service.name), block), {
    mode: 'edit'
  })
}

async function writeHandler(ctx, p, meta, info, template) {
  const layout = serviceLayout({ cdsFile: p.service.file, lang: ctx.lang })
  const { containerPath, adapterImport } = handlerImports(layout.dir, ctx.lang)
  const serviceName = shortName(p.service.name)
  await upsertFile(
    ctx.writer,
    layout.jsFile,
    () => render('handler', { serviceName, containerPath, lang: ctx.lang }),
    (content) => addHandlerUnboundAction(content, meta, info, adapterImport, template)
  )
}

async function enablePerActionTools(writer) {
  const pkg = JSON.parse(await writer.read('package.json'))
  if (pkg.cds?.mcp?.per_action_tool === true) return
  const cds = { ...pkg.cds, mcp: { ...pkg.cds?.mcp, per_action_tool: true } }
  await writer.write('package.json', JSON.stringify({ ...pkg, cds }, null, 2), { mode: 'edit' })
}

/** Ajoute la méthode de recherche au service applicatif, et son test. */
async function writeSearch(ctx, meta, info) {
  const paths = pathsFor(meta, layoutOf(ctx.manifest ?? (await readManifest(ctx.root))))
  const complete = async (file, add) => {
    const content = await ctx.writer.read(file)
    // --dry-run sur une entité pas encore générée, ou test absent : rien à compléter
    if (content !== null) await ctx.writer.write(file, add(content, info), { mode: 'edit' })
  }
  await complete(paths.service, addServiceSearch)
  if (ctx.opts.tests !== false) await complete(paths.testService, addSearchTest)
}

async function apply(ctx, p) {
  await ensureExposed(ctx.writer, p.service, p.entity)
  await ensureExposed(ctx.writer, p.service, p.returns)
  const spec = { name: p.name, params: p.params, returns: p.returns ? p.returns.name : false }
  const generated = await generateFromEntity(ctx, p.entity.target, {
    parts: ['domain', 'repository', 'service'],
    actions: p.search ? [] : [spec],
    withTests: ctx.opts.tests !== false
  })
  const meta = { ...generated.meta, entityName: p.entity.name }
  const info = {
    ...describeAction(spec, meta),
    keyName: p.key?.name,
    firstParam: p.params[0]?.name
  }
  await writeCds(ctx.writer, p)
  if (p.search) await writeSearch(ctx, meta, info)
  await writeHandler(ctx, p, meta, info, p.search ? 'handler-search' : undefined)
  if (ctx.opts.perActionTool) await enablePerActionTools(ctx.writer)
  if (ctx.writer.dryRun) return
  const compiled = compileCds(ctx.root)
  if (!compiled.ok) throw new CliError(`Compilation CDS échouée :\n${compiled.output}`)
}

function report(ctx, p) {
  ctx.out.title(`cdx add mcp capability ${p.name}`)
  ctx.writer.printSummary()
  const names = p.params.map((param) => param.name)
  const inputs = (p.key ? [p.key.name, ...names] : names).join(', ')
  const output = p.returns ? ` → ${p.returns.name}${p.search ? '[]' : ''}` : ''
  ctx.out.success(`Capacité ${p.service.name}.${p.name}(${inputs})${output} sur ${p.entity.name}`)
  const tool = ctx.opts.perActionTool ? `outil MCP "${p.name}"` : 'outil MCP "call"'
  const next = p.search
    ? 'recherche par égalité, 100 lignes au plus'
    : 'implémente la logique dans le service applicatif'
  ctx.out.info(`   → appelable via ${tool} ; ${next}.`)
  if (!p.description) {
    ctx.out.warn('Sans --description, l’agent IA ne sait pas quand utiliser cette capacité.')
  }
}

/**
 * `cdx add mcp capability <nom>` : ajoute à un service exposé en MCP une action NON LIÉE
 * (seules celles-ci sont publiées par @cap-js/mcp), avec la clé de l'entité en paramètre
 * (ou, en recherche, des colonnes comme critères),
 * le code domaine / service applicatif et le handler. Tout est annulé si la compilation échoue.
 */
async function runAddMcpCapability(ctx, rawName) {
  assertCapProject(ctx.root)
  const p = await plan(ctx, rawName)
  try {
    await apply(ctx, p)
  } catch (error) {
    await ctx.writer.rollback()
    throw error
  }
  report(ctx, p)
  return p
}

module.exports = { runAddMcpCapability }
