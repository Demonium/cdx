const path = require('node:path')
const { render } = require('../core/templates')
const { normalize } = require('../core/names')
const { CliError } = require('../core/errors')
const { maskComments, mergeUsing, appendBlock, matchingBrace } = require('../cds/cdsEdit')

const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/** Emplacements du service CAP : srv/<dossier>/<nom-kebab>.cds + .js, route OData. */
function serviceLayout({ servicePath, serviceName, cdsFile, lang = 'js' }) {
  if (cdsFile) {
    const dir = path.posix.dirname(cdsFile)
    return {
      dir,
      cdsFile,
      jsFile: cdsFile.replace(/.cds$/, `.${lang}`),
      route: dir.split('/').pop(),
      kebab: path.posix.basename(cdsFile, '.cds')
    }
  }
  const dir = servicePath.replace(/\/+$/, '')
  const kebab = normalize(serviceName).kebab
  const last = dir.split('/').pop()
  return {
    dir,
    cdsFile: `${dir}/${kebab}.cds`,
    jsFile: `${dir}/${kebab}.${lang}`,
    route: dir === 'srv' ? kebab.replace(/-service$/, '') : last,
    kebab
  }
}

function relativeUsing(fromDir, source) {
  // modèle importé (cds import --as csn|json) : `using from` sans extension, comme pour .cds
  const rel = path.posix.relative(fromDir, source).replace(/\.(cds|csn|json)$/, '')
  return rel.startsWith('.') ? rel : `./${rel}`
}

function existingAlias(text, namespace) {
  const match = maskComments(text).match(new RegExp(`${escapeRe(namespace)}\\s+as\\s+(\\w+)`))
  return match ? match[1] : undefined
}

function exposure(meta, infos, text = '') {
  const namespace = meta.namespace
  const alias = namespace ? (existingAlias(text, namespace) ?? namespace.split('.').pop()) : ''
  return {
    namespace,
    alias,
    target: namespace ? `${alias}.${meta.entityName}` : meta.entityName,
    usingName: namespace ? `${namespace} as ${alias}` : meta.entityName
  }
}

const actionLine = (info) => `action ${info.action}(${info.cdsParams})${info.returnsClause};`

function entityBlock(meta, infos, target) {
  const head = `  entity ${meta.entityName} as projection on ${target}`
  if (infos.length === 0) return `${head};`
  const lines = infos.map((info) => `    ${actionLine(info)}`).join('\n')
  return `${head} actions {\n${lines}\n  };`
}

function statementEnd(masked, start) {
  let depth = 0
  for (let i = start; i < masked.length; i++) {
    if (masked[i] === '{') depth++
    if (masked[i] === '}') depth--
    if (masked[i] === ';' && depth === 0) return i
  }
  return -1
}

function addActionsToStatement(text, start, infos) {
  const masked = maskComments(text)
  const end = statementEnd(masked, start)
  if (end === -1) throw new CliError('Déclaration d’entité CDS ambiguë dans le service.')
  const statement = masked.slice(start, end)
  const missing = infos.filter(
    (info) => !new RegExp(`\\baction\\s+${info.action}\\b`).test(statement)
  )
  if (missing.length === 0) return text
  const lines = missing.map((info) => `    ${actionLine(info)}`).join('\n')
  const block = statement.match(/\bactions\s*\{/)
  if (!block) return `${text.slice(0, end)} actions {\n${lines}\n  }${text.slice(end)}`
  const close = matchingBrace(text, start + block.index + block[0].length - 1)
  return `${text.slice(0, close).trimEnd()}\n${lines}\n  ${text.slice(close)}`
}

/** Ajoute l'exposition de l'entité (et ses actions) à un fichier de service existant. */
function addExposure(text, spec) {
  const { meta, infos, serviceName, usingPath } = spec
  const info = exposure(meta, infos, text)
  // entité déclarée dans ce fichier même (--without-schema) : aucun import vers soi-même
  const withUsing = spec.own ? text : mergeUsing(text, [info.usingName], usingPath)
  const masked = maskComments(withUsing)
  const service = masked.match(new RegExp(`\\bservice\\s+${serviceName}\\b[^{;]*\\{`))
  if (!service) {
    return appendBlock(withUsing, serviceBlock(spec, info))
  }
  const open = service.index + service[0].length - 1
  const close = matchingBrace(withUsing, open)
  if (close === -1) throw new CliError(`Service ${serviceName} : accolades non appariées.`)
  const body = masked.slice(open + 1, close)
  const entity = body.match(new RegExp(`\\bentity\\s+${meta.entityName}\\b`))
  if (entity) return addActionsToStatement(withUsing, open + 1 + entity.index, infos)
  const block = entityBlock(meta, infos, info.target)
  return `${withUsing.slice(0, close).trimEnd()}\n\n${block}\n${withUsing.slice(close)}`
}

function serviceBlock({ meta, infos, serviceName, route }, info) {
  return `@path: '/${route}'\nservice ${serviceName} {\n${entityBlock(meta, infos, info.target)}\n}`
}

function newServiceFile(spec, layout) {
  const info = exposure(spec.meta, spec.infos)
  return render('service-cds', {
    usingStatement: `using { ${info.usingName} } from '${spec.usingPath}';`,
    path: layout.route,
    serviceName: spec.serviceName,
    entityBlock: entityBlock(spec.meta, spec.infos, info.target)
  })
}

/** Crée ou complète le fichier CDS du service ; retourne le statut d'écriture. */
async function upsertServiceCds(writer, spec) {
  const layout = serviceLayout(spec)
  // spec.cdsFile (service existant) a priorité sur le chemin calculé
  const usingPath = relativeUsing(layout.dir, spec.meta.source)
  const own = path.posix.normalize(spec.meta.source ?? '') === layout.cdsFile
  const full = { ...spec, usingPath, route: layout.route, own }
  const existing = await writer.read(layout.cdsFile)
  // jamais de remplacement d'un service existant (même avec --force) : ajout seulement
  const fresh = existing === null
  const content = fresh ? newServiceFile(full, layout) : addExposure(existing, full)
  return writer.write(layout.cdsFile, content, { mode: fresh ? 'create' : 'edit' })
}

/** Ajoute `using from './…'` à un fichier index (srv/index.cds par défaut) sans doublon. */
/** Chemin du `using from` d'un fichier .cds tel que l'écrit son index (sans extension ni /index). */
function indexImportPath(indexFile, cdsFile) {
  return relativeUsing(path.posix.dirname(indexFile), cdsFile).replace(/\/index$/, '')
}

/** L'index référence-t-il déjà ce chemin ? (les commentaires sont ignorés) */
function indexReferences(indexText, importPath) {
  if (indexText === null) return false
  const pattern = new RegExp(`using\\s+from\\s+['"]${escapeRe(importPath)}(\\.cds)?['"]`)
  return pattern.test(maskComments(indexText))
}

async function ensureIndexUsing(writer, cdsFile, indexFile = 'srv/index.cds') {
  const importPath = indexImportPath(indexFile, cdsFile)
  const existing = await writer.read(indexFile)
  if (indexReferences(existing, importPath)) return 'unchanged'
  const head = existing ? `${existing.trimEnd()}\n` : ''
  const next = `${head}using from '${importPath}';\n`
  // fichier d'index : lignes `using` seulement, ni diff ni .bak
  return writer.write(indexFile, next, { mode: 'generated' })
}

/** Bloc OData déclarant le CRUD standard (insert / update / delete) d'une entité de service. */
function capabilitiesBlock(serviceName, entityName) {
  return [
    `annotate ${serviceName}.${entityName} with @Capabilities: {`,
    '  InsertRestrictions: { Insertable: true },',
    '  UpdateRestrictions: { Updatable: true },',
    '  DeleteRestrictions: { Deletable: true }',
    '};'
  ].join(String.fromCharCode(10))
}

/** Ajoute les annotations CRUD standard au .cds du service (sans doublon, sans rien modifier d'autre). */
async function ensureCrudCapabilities(writer, cdsFile, serviceName, entityName) {
  const existing = await writer.read(cdsFile)
  if (existing === null) return 'missing'
  const pattern = String.raw`annotate\s+${escapeRe(serviceName)}\.${escapeRe(entityName)}\s+with\s+@Capabilities`
  const declared = new RegExp(pattern)
  if (declared.test(maskComments(existing))) return 'unchanged'
  const next = appendBlock(existing, capabilitiesBlock(serviceName, entityName))
  return writer.write(cdsFile, next, { mode: 'edit' })
}

module.exports = {
  ensureCrudCapabilities,
  serviceLayout,
  upsertServiceCds,
  ensureIndexUsing,
  indexImportPath,
  indexReferences,
  addExposure,
  relativeUsing
}
