const { render } = require('../core/templates')
const { insertAtMarker: rawInsert, ensureImport } = require('./markers')
const { CliError } = require('../core/errors')
const { renderType } = require('../cds/cdsText')

/** Insère au marqueur ou échoue explicitement (jamais de succès silencieux). */
function insertAtMarker(content, name, snippet) {
  const result = rawInsert(content, name, snippet)
  if (!result.found) {
    throw new CliError(`Marqueur “// cdx:${name}” introuvable : ajoute-le ou utilise --force.`)
  }
  return result
}

/** Import de BusinessError depuis un fichier domaine / service (selon le layout du projet). */
const errorsImport = (imports) => imports.importErrors
/** Même import depuis un fichier de test. */
const testErrorsImport = (imports) => imports.importTestErrors

const QUANTITY = [{ name: 'quantity', type: 'Integer' }]
const STOCK_ACTIONS = { decreaseStock: 'decrease', increaseStock: 'increase' }
const NUMERIC = ['Integer', 'Integer64', 'Decimal', 'Double']

function sampleLiteral(param) {
  if (NUMERIC.includes(param.type)) return '1'
  return param.type === 'Boolean' ? 'true' : `'${param.name}-1'`
}

/**
 * Décrit une action. `input` : nom (string) ou { name, params: [champs], returns }.
 * Les actions de stock connues (entité avec `stock`) sont implémentées, les autres sont des stubs 501.
 */
function describeAction(input, meta) {
  const spec = typeof input === 'string' ? { name: input } : input
  const kind = meta.hasStock && !spec.params?.length ? STOCK_ACTIONS[spec.name] : undefined
  const params = kind ? QUANTITY : (spec.params ?? [])
  const names = params.map((p) => p.name)
  return {
    action: spec.name,
    lang: meta.lang,
    className: meta.className,
    classCamel: meta.classCamel,
    entityName: meta.entityName,
    keyName: meta.keyName,
    paramNames: names,
    paramList: names.join(', '),
    cdsParams: params.map((p) => `${p.name} : ${renderType(p, '')}`).join(', '),
    // returns : false (aucun retour), nom d'entité du service, sinon l'entité de base
    returnsClause:
      spec.returns === false
        ? ''
        : ` returns ${typeof spec.returns === 'string' ? spec.returns : meta.entityName}`,
    sampleArgs: kind ? '2' : params.map(sampleLiteral).join(', '),
    decrease: kind === 'decrease',
    increase: kind === 'increase',
    persistStock: Boolean(kind),
    guardActive: Boolean(kind) && meta.hasActive
  }
}

/** `this.on('event', Entité` quel que soit le découpage en lignes appliqué par le formateur. */
const hasHandler = (content, event, entityName) =>
  new RegExp(`this\\.on\\(\\s*'${event}'\\s*,\\s*${entityName}\\b`).test(content)

const isDefined = (content, action) => new RegExp(`\\b${action}\\s*\\(`).test(content)
const isTested = (content, action) => content.includes(`action ${action} :`)

function addAll(content, infos, accept, name, template) {
  let next = content
  for (const info of infos.filter((i) => accept(next, i.action))) {
    next = insertAtMarker(next, name, `${render(template, info)}\n`).content
  }
  return next
}

function addDomainActions(content, infos, imports) {
  if (infos.length === 0) return content
  const next = ensureImport(content, errorsImport(imports), 'BusinessError')
  return addAll(next, infos, (c, a) => !isDefined(c, a), 'actions', 'domain-action')
}

function addServiceActions(content, infos) {
  return addAll(content, infos, (c, a) => !isDefined(c, a), 'actions', 'service-action')
}

function addDomainTests(content, infos, imports) {
  if (infos.length === 0) return content
  const next = ensureImport(content, testErrorsImport(imports), 'BusinessError')
  return addAll(next, infos, (c, a) => !isTested(c, a), 'tests', 'test-action-domain')
}

function addServiceTests(content, infos) {
  return addAll(content, infos, (c, a) => !isTested(c, a), 'tests', 'test-action-service')
}

/** Recherche : méthode du service applicatif seulement (aucune règle de domaine). */
function addServiceSearch(content, info) {
  return addAll(content, [info], (c, name) => !isDefined(c, name), 'actions', 'service-search')
}

function addSearchTest(content, info) {
  return addAll(content, [info], (c, name) => !isTested(c, name), 'tests', 'test-search-service')
}

function withHandlerServices(content, meta, adapterImport) {
  const next = ensureImport(content, adapterImport, 'CapErrorAdapter')
  if (next.includes(`${meta.classCamel}Service } = this.container`)) return next
  return insertAtMarker(next, 'services', render('handler-services', meta)).content
}

function addHandlerActions(content, meta, infos, adapterImport) {
  if (infos.length === 0) return content
  let next = withHandlerServices(content, meta, adapterImport)
  for (const info of infos) {
    if (hasHandler(next, info.action, meta.entityName)) continue
    next = insertAtMarker(next, 'handlers', render('handler-action', info)).content
  }
  return next
}

const CRUD_OPERATIONS = ['create', 'update', 'delete']
const CRUD_EVENTS = { create: 'CREATE', update: 'UPDATE', delete: 'DELETE' }
const VALIDATE_METHOD = `  /** Règles métier avant création / mise à jour : lever une BusinessError si invalide. */
  validate() {}
`

const crudFlags = (meta, op) => ({
  ...meta,
  isCreate: op === 'create',
  isUpdate: op === 'update',
  isDelete: op === 'delete'
})

/** Domaine : point d'extension validate(), appelé par le service avant create / update. */
function addDomainCrud(content, ops, imports) {
  if (ops.length === 0 || isDefined(content, 'validate')) return content
  const withImport = ensureImport(content, errorsImport(imports), 'BusinessError')
  return insertAtMarker(
    withImport,
    'actions',
    `${VALIDATE_METHOD}
`
  ).content
}

function addServiceCrud(content, meta, ops) {
  let next = content
  for (const op of ops.filter((o) => !isDefined(next, `${o}${meta.className}`))) {
    next = insertAtMarker(
      next,
      'actions',
      `${render('service-crud', crudFlags(meta, op))}
`
    ).content
  }
  return next
}

function addServiceCrudTests(content, meta, ops) {
  if (ops.length === 0 || content.includes('crud :')) return content
  const flags = {
    ...meta,
    isCreate: ops.includes('create'),
    isUpdate: ops.includes('update'),
    isDelete: ops.includes('delete')
  }
  return insertAtMarker(
    content,
    'tests',
    `${render('test-crud-service', flags)}
`
  ).content
}

function addHandlerCrud(content, meta, ops, adapterImport) {
  if (ops.length === 0) return content
  let next = withHandlerServices(content, meta, adapterImport)
  for (const op of ops) {
    if (hasHandler(next, CRUD_EVENTS[op], meta.entityName)) continue
    next = insertAtMarker(next, 'handlers', render('handler-crud', crudFlags(meta, op))).content
  }
  return next
}

module.exports = {
  CRUD_OPERATIONS,
  addDomainCrud,
  addServiceCrud,
  addServiceCrudTests,
  addHandlerCrud,
  describeAction,
  addDomainActions,
  addServiceActions,
  addServiceSearch,
  addSearchTest,
  addDomainTests,
  addServiceTests,
  addHandlerActions,
  withHandlerServices,
  insertAtMarker
}
