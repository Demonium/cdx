const { CliError } = require('../core/errors')
const { normalize } = require('../core/names')
const { assertCdsPath, assertQualified } = require('../core/validate')
const { resolveInProject } = require('../core/paths')
const { discoverSchemas, groupByNamespace } = require('../cds/discover')

function dedicatedFile(file, names) {
  const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : 'db'
  return `${dir}/${names.pluralKebab}.cds`
}

function requireUnderDb(file) {
  assertCdsPath(file, '--schema')
  if (!file.startsWith('db/')) throw new CliError(`--schema doit pointer dans db/ : "${file}"`)
  return file
}

async function chooseNamespace(ctx, groups) {
  const { namespace } = ctx.opts
  if (namespace) return assertQualified(namespace, '--namespace')
  const choices = groups.map((g) => ({
    name: `${g.namespace}   ${g.files.join(', ')}`,
    value: g.namespace
  }))
  return ctx.prompter.select('Sélectionne le namespace :', choices)
}

async function resolveAmbiguity(ctx, target, names) {
  const proposal = dedicatedFile(target.file, names)
  ctx.out.warn(`${target.file} contient plusieurs namespaces ou contextes : emplacement ambigu.`)
  const create = await ctx.prompter.confirm(`Créer un fichier dédié (${proposal}) ?`, false)
  if (!create) {
    throw new CliError('Fichier ambigu : précise un autre --schema ou accepte le fichier dédié.')
  }
  return { ...target, file: proposal, mode: 'new', existing: null }
}

/** Cas "aucun namespace" : on ne l'invente jamais silencieusement. */
async function resolveWithoutNamespace(ctx, schemas, names) {
  const choices = [
    { name: 'Créer l’entité sans namespace', value: 'none' },
    { name: 'Ajouter un namespace au fichier sélectionné', value: 'add' },
    { name: 'Annuler', value: 'cancel' }
  ]
  const answer = await ctx.prompter.select('Aucun namespace trouvé dans db/ :', choices)
  if (answer === 'cancel') throw new CliError('Opération annulée.')
  const files = schemas.map((s) => ({ name: s.file, value: s.file }))
  if (answer === 'none') {
    const dedicated = `db/${names.pluralKebab}.cds`
    const options = [{ name: `${dedicated}   (nouveau fichier)`, value: dedicated }, ...files]
    const file = await ctx.prompter.select('Fichier cible :', options)
    const exists = schemas.some((s) => s.file === file)
    return { file, namespace: '', mode: exists ? 'noNamespace' : 'new' }
  }
  const file = await ctx.prompter.select('Fichier cible :', files)
  const namespace = await ctx.prompter.input('Namespace à ajouter :')
  return { file, namespace: assertQualified(namespace, 'namespace'), mode: 'addNamespace' }
}

function assertDeclaredNamespace(ctx, schema, declared) {
  const [first] = schema.namespaces
  if (first && declared && first !== declared && !schema.ambiguous) {
    throw new CliError(`${schema.file} déclare le namespace ${first}, pas ${declared}.`)
  }
  if (!first && !declared && !ctx.opts.withoutNamespace) {
    throw new CliError(
      `${schema.file} n’a pas de namespace : précise --namespace ou --without-namespace.`
    )
  }
}

function targetFromSchema(ctx, schemas) {
  const file = requireUnderDb(ctx.opts.schema)
  const schema = schemas.find((s) => s.file === file)
  const declared = ctx.opts.namespace
    ? assertQualified(ctx.opts.namespace, '--namespace')
    : undefined
  if (!schema) {
    if (!declared) throw new CliError('Nouveau fichier : --namespace est requis avec --schema.')
    return { file, namespace: declared, mode: 'new' }
  }
  assertDeclaredNamespace(ctx, schema, declared)
  const [first] = schema.namespaces
  const mode = first || !declared ? 'append' : 'addNamespace'
  return { file, namespace: first || declared || '', mode }
}

/** Par défaut : un dossier et un fichier par entité (db/<ns>/<entités>/<entités>.cds). */
function entityFile(namespace, names) {
  const segment = normalize(namespace.split('.').pop() || 'app').kebab
  return `db/${segment}/${names.pluralKebab}/${names.pluralKebab}.cds`
}

async function targetFromDiscovery(ctx, schemas, names) {
  const groups = groupByNamespace(schemas)
  if (groups.length === 0 && !ctx.opts.namespace) {
    if (schemas.length === 0) throw new CliError('Aucun fichier CDS dans db/.')
    return resolveWithoutNamespace(ctx, schemas, names)
  }
  const namespace = await chooseNamespace(ctx, groups)
  const proposal = entityFile(namespace, names)
  const file = requireUnderDb(await ctx.prompter.input('Fichier de l’entité :', proposal))
  const exists = groups.some((g) => g.files.includes(file))
  return { file, namespace, mode: exists ? 'append' : 'new' }
}

/** Détermine fichier cible + namespace (options, sinon questionnaire). */
async function resolveTarget(ctx, names) {
  const schemas = discoverSchemas(ctx.root)
  let target = ctx.opts.schema
    ? targetFromSchema(ctx, schemas)
    : await targetFromDiscovery(ctx, schemas, names)
  const schema = schemas.find((s) => s.file === target.file)
  target = { ...target, schema, existing: await ctx.writer.read(target.file) }
  if (target.existing === null && target.mode === 'append') target.mode = 'new'
  if (schema && schema.ambiguous) target = await resolveAmbiguity(ctx, target, names)
  resolveInProject(ctx.root, target.file)
  return target
}

module.exports = { resolveTarget }
