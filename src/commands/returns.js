const path = require('node:path')
const { CliError } = require('../core/errors')
const { normalize } = require('../core/names')
const { listEntities } = require('../cds/model')
const { maskComments } = require('../cds/cdsEdit')
const { relativeUsing } = require('../gen/srvCds')
const { addToService } = require('../gen/unboundAction')
const { PROJECT_FILE } = require('./cdsService')

const NONE = 'none'
const BASE = 'entity'
const RETURNS_QUESTION = 'Entité retournée :'
const BASE_QUESTION = 'Entité de base (clé et colonnes en paramètres) :'

const shortName = (name) => name.split('.').pop()
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/**
 * Entités existantes utilisables par une action : celles du service (`first` en tête), puis
 * celles du schéma qu'il n'expose pas encore (elles y seront exposées à la volée).
 */
function entityCandidates(csn, service, first) {
  const exposed = service.entities.map((e) => ({ name: e.name, target: e.target, exposed: true }))
  const names = new Set(exposed.map((e) => e.name))
  const targets = new Set(exposed.map((e) => e.target))
  const schema = listEntities(csn)
    .filter((e) => PROJECT_FILE.test(e.file ?? '') && !targets.has(e.fqn) && !names.has(e.name))
    .map((e) => ({
      name: e.name,
      target: e.fqn,
      exposed: false,
      namespace: e.namespace,
      source: e.file
    }))
  const all = [...exposed, ...schema]
  return first ? all.sort((a, b) => Number(b.name === first) - Number(a.name === first)) : all
}

function resolveCandidate(candidates, token, what, extra = []) {
  const names = normalize(token.split('.').pop())
  const found = candidates.find(
    (c) =>
      c.name === token || c.target === token || c.name === names.plural || c.name === names.pascal
  )
  if (found) return found
  const list = [...candidates.map((c) => c.name), ...extra].join(', ')
  throw new CliError(`${what} "${token}" introuvable. Entités possibles : ${list}.`)
}

const label = (c) => `${c.name}   (${c.target}${c.exposed ? '' : ', sera exposée dans le service'})`
const toChoices = (candidates) => candidates.map((c) => ({ name: label(c), value: c.name }))

/**
 * Entité de base d'une capacité (clé + colonnes proposées en paramètres) : `--entity`, sinon
 * choix interactif dès qu'il existe plusieurs entités, sinon la seule entité du service.
 */
async function chooseBaseEntity(ctx, csn, service) {
  const candidates = entityCandidates(csn, service)
  if (ctx.opts.entity) return resolveCandidate(candidates, ctx.opts.entity, 'Entité')
  if (candidates.length === 0) throw new CliError('Aucune entité dans le schéma du projet.')
  if (candidates.length === 1) return candidates[0]
  if (!ctx.prompter.interactive && service.entities.length === 1) return candidates[0]
  const picked = await ctx.prompter.select(BASE_QUESTION, toChoices(candidates), candidates[0].name)
  return candidates.find((c) => c.name === picked)
}

/**
 * Entité retournée par une action : `--returns <Entité|none>`, sinon choix interactif parmi les
 * entités existantes, sinon l'entité de base. Renvoie `null` pour « aucun retour ».
 */
async function chooseReturns(ctx, csn, service, base) {
  const option = ctx.opts.returns
  if (option === NONE) return null
  const candidates = entityCandidates(csn, service, base.name)
  if (option && option !== BASE) {
    return resolveCandidate(candidates, option, 'Entité retournée', [NONE])
  }
  if (option === BASE || !ctx.prompter.interactive) return candidates[0]
  const choices = [...toChoices(candidates), { name: '(aucun retour)', value: '' }]
  const picked = await ctx.prompter.select(RETURNS_QUESTION, choices, base.name)
  return picked ? candidates.find((c) => c.name === picked) : null
}

/** Alias déjà déclaré pour ce namespace (`using { ns as alias } from …`), s'il existe. */
const namespaceAlias = (masked, namespace) =>
  masked.match(new RegExp(String.raw`\b${escapeRe(namespace)}\s+as\s+(\w+)`))?.[1]

/**
 * `using` à ajouter pour référencer l'entité : si le namespace a déjà un alias (importé depuis un
 * autre fichier), on se contente de charger le fichier — réimporter l'alias serait un doublon.
 */
function importFor(masked, target, fromDir) {
  const source = relativeUsing(fromDir, target.source)
  const alias = namespaceAlias(masked, target.namespace)
  if (alias) return { alias, using: `using from '${source}';` }
  const fresh = target.namespace.split('.').pop()
  return { alias: fresh, using: `using { ${target.namespace} as ${fresh} } from '${source}';` }
}

const declaresEntity = (masked, name) => new RegExp(String.raw`\bentity\s+${name}\b`).test(masked)

/** Ajoute au service la projection d'une entité du schéma (idempotent : une seule fois). */
async function ensureExposed(writer, service, target) {
  if (!target || target.exposed) return
  if (!target.namespace) {
    throw new CliError(`${target.name} n’a pas de namespace : expose-la d’abord dans le service.`)
  }
  const text = await writer.read(service.file)
  const masked = maskComments(text)
  if (declaresEntity(masked, target.name)) return
  const { alias, using } = importFor(masked, target, path.posix.dirname(service.file))
  const loaded = masked.includes(using) ? text : `${using}\n${text}`
  const projection = `  entity ${target.name} as projection on ${alias}.${target.name};`
  const next = addToService(loaded, shortName(service.name), projection)
  await writer.write(service.file, next, { mode: 'edit' })
}

module.exports = { chooseBaseEntity, chooseReturns, ensureExposed }
