const path = require('node:path')
const { CliError } = require('../core/errors')
const { normalize } = require('../core/names')
const { assertName, assertIdentifier, parseList } = require('../core/validate')
const { compileCds } = require('../core/cdsRunner')
const { loadModel, listEntities } = require('../cds/model')
const { parseFields } = require('../cds/fieldSpec')
const { renderEntity } = require('../cds/cdsText')
const { mergeUsing, setNamespace, appendBlock } = require('../cds/cdsEdit')
const { relativeUsing } = require('../gen/srvCds')
const { ensureIndexChain } = require('../gen/indexChain')
const { resolveTarget } = require('./entityTarget')
const { askFields } = require('./entityFields')
const { SERVICE_MODE, serviceTarget, insertInService } = require('./serviceEntity')
const {
  chooseSource,
  assertSourceOptions,
  chooseBaseEntity,
  presetFromEntity,
  runFromOData
} = require('./entitySource')

const COMMON = '@sap/cds/common'
const KNOWN_ASPECTS = ['cuid', 'managed', 'temporal']

async function chooseEntityName(ctx, names, override) {
  const proposal = override ?? names.plural
  ctx.out.info(`Classe demandée : ${names.pascal}`)
  ctx.out.info(`Entité proposée : ${proposal}`)
  if (!ctx.prompter.interactive) return assertIdentifier(proposal, 'entité')
  const answer = await ctx.prompter.input('Nom de l’entité :', proposal)
  return assertIdentifier(answer, 'entité')
}

async function chooseAspects(ctx, defaultAspects = []) {
  if (ctx.opts.aspects !== undefined) {
    const aspects = parseList(ctx.opts.aspects)
    const unknown = aspects.find((a) => !KNOWN_ASPECTS.includes(a))
    if (unknown) throw new CliError(`Aspect inconnu : "${unknown}" (${KNOWN_ASPECTS.join(', ')})`)
    return aspects
  }
  if (!ctx.prompter.interactive) return defaultAspects
  const aspects = []
  if (await ctx.prompter.confirm('Utiliser l’aspect cuid ?', true)) aspects.push('cuid')
  if (await ctx.prompter.confirm('Utiliser l’aspect managed ?', true)) aspects.push('managed')
  return aspects
}

async function chooseFields(ctx, aspects, entities, defaults, preset) {
  const needsKey = !aspects.includes('cuid')
  let fields
  if (ctx.opts.fields) fields = parseFields(ctx.opts.fields)
  else if (preset) fields = preset.map((field) => ({ ...field }))
  else if (ctx.prompter.interactive) fields = await askFields(ctx.prompter, { entities, needsKey })
  else if (defaults) fields = parseFields(defaults)
  else throw new CliError('--fields est requis en mode non interactif.')
  if (ctx.opts.key) {
    const keyField = fields.find((f) => f.name === ctx.opts.key)
    if (!keyField) throw new CliError(`--key : champ inconnu "${ctx.opts.key}"`)
    keyField.key = true
  }
  if (needsKey && !fields.some((f) => f.key)) {
    throw new CliError(
      'Une clé est requise : utilise l’aspect cuid, --key <champ> ou key dans --fields.'
    )
  }
  return fields
}

/** Ajoute les `using` nécessaires aux cibles d'associations définies dans d'autres fichiers. */
function addRelationUsings(text, fields, { file, entities }) {
  let next = text
  for (const field of fields.filter((f) => f.target)) {
    const target = entities.find((e) => e.fqn === field.target)
    if (!target) throw new CliError(`Entité cible introuvable : ${field.target}`)
    if (target.file === file) continue
    const alias = `${normalize(target.namespace.split('.').pop() || 'Local').pascal}${target.name}`
    const source = relativeUsing(path.posix.dirname(file), target.file)
    next = mergeUsing(next, [`${target.fqn} as ${alias}`], source)
    field.targetRef = alias
  }
  return next
}

function buildContent(target, plan, entities) {
  const inService = target.mode === SERVICE_MODE
  let text = target.existing ?? ''
  if (target.mode === 'new' && target.namespace) text = `namespace ${target.namespace};\n`
  if (target.mode === 'addNamespace') text = setNamespace(text, target.namespace)
  const aspects = plan.aspects.filter((a) => KNOWN_ASPECTS.includes(a))
  if (aspects.length > 0) text = mergeUsing(text, aspects, COMMON)
  text = addRelationUsings(text, plan.fields, { file: target.file, entities })
  const block = renderEntity({ ...plan, namespace: target.namespace })
  return {
    text: inService ? insertInService(text, target, block) : appendBlock(text, block),
    block
  }
}

function assertNew(target, plan, entities) {
  const exists = entities.some((e) => e.fqn === plan.fqn)
  const inFile = target.schema?.entities.includes(plan.name) && target.mode === 'append'
  if (exists || inFile) throw new CliError(`L’entité ${plan.fqn} existe déjà.`)
}

async function applyAndValidate(ctx, target, content) {
  await ctx.writer.write(target.file, content, { mode: 'edit' })
  if (target.mode === SERVICE_MODE) {
    await ensureIndexChain(ctx.writer, target.file, 'srv')
  } else if (
    target.file !== 'db/index.cds' &&
    (target.mode === 'new' || target.file.split('/').length > 2)
  ) {
    await ensureIndexChain(ctx.writer, target.file, 'db')
  }
  if (ctx.writer.dryRun) return false
  const result = compileCds(ctx.root)
  if (result.ok) return true
  await ctx.writer.rollback()
  throw new CliError(`Compilation CDS échouée — fichier restauré.\n${result.output}`)
}

function printPreview(ctx, target, plan, block) {
  ctx.out.info(`Fichier : ${target.file}`)
  ctx.out.info(`Namespace : ${target.namespace || '(aucun)'}`)
  ctx.out.info(`Entité : ${plan.name}`)
  block.split('\n').forEach((line) => ctx.out.added(`+ ${line}`))
}

function printSummary(ctx, target, plan) {
  const { out } = ctx
  out.success(`Namespace sélectionné : ${target.namespace || '(aucun)'}`)
  const kind = target.mode === SERVICE_MODE ? 'Service modifié (hors db/)' : 'Schéma modifié'
  out.success(`${kind} : ${target.file}`)
  out.success(`Entité créée : ${plan.fqn}`)
  if (plan.aspects.length > 0) out.success(`Import CDS mis à jour : ${plan.aspects.join(', ')}`)
  out.success('Compilation CDS réussie')
  if (ctx.writer.backup) out.success(`Sauvegarde créée : ${target.file}.bak`)
}

/**
 * `cdx generate entity` — retourne { fqn, file } ou null si dry-run / refus.
 * `options.entityName` impose le nom de l'entité, `options.defaultFields` sert au mode non interactif.
 */
async function runEntity(ctx, rawName, options = {}) {
  const names = normalize(assertName(rawName, 'nom d’entité'))
  const source = await chooseSource(ctx)
  assertSourceOptions(ctx.opts, source)
  // service OData : l'entité est distante, elle n'a ni fichier db/ ni schéma local à créer
  if (source === 'odata') return runFromOData(ctx, rawName)
  const csn = await loadModel(ctx.root)
  const entities = listEntities(csn)
  const base = source === 'db' ? await chooseBaseEntity(ctx, entities) : null
  const target = ctx.opts.withoutSchema
    ? await serviceTarget(ctx, names)
    : await resolveTarget(ctx, names)
  const name = await chooseEntityName(ctx, names, options.entityName)
  const fqn = target.namespace ? `${target.namespace}.${name}` : name
  const preset = base ? presetFromEntity(csn, base, ctx.out) : null
  const aspects =
    preset && ctx.opts.aspects === undefined
      ? preset.aspects
      : await chooseAspects(ctx, options.defaultAspects)
  const fields = await chooseFields(ctx, aspects, entities, options.defaultFields, preset?.fields)
  const plan = { name, fqn, aspects, fields }
  assertNew(target, plan, entities)
  const { text, block } = buildContent(target, plan, entities)
  printPreview(ctx, target, plan, block)
  if (!(await ctx.prompter.confirm('Appliquer cette modification ?', true))) return null
  const compiled = await applyAndValidate(ctx, target, text)
  if (compiled) printSummary(ctx, target, plan)
  else ctx.out.warn('Mode --dry-run : aucune modification écrite.')
  return compiled ? { fqn, file: target.file } : null
}

module.exports = { runEntity, buildContent, KNOWN_ASPECTS }
