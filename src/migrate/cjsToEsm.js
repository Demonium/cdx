const fs = require('node:fs')
const path = require('node:path')
const { builtinModules } = require('node:module')
const acorn = require('acorn')

const BUILTINS = new Set(builtinModules)
const UNSUPPORTED_GLOBALS = new Set(['require', 'module', 'exports'])

const isRequireCall = (node) =>
  node?.type === 'CallExpression' &&
  node.callee.type === 'Identifier' &&
  node.callee.name === 'require' &&
  node.arguments.length === 1 &&
  node.arguments[0].type === 'Literal' &&
  typeof node.arguments[0].value === 'string'

const isModuleExports = (node) =>
  node?.type === 'MemberExpression' &&
  !node.computed &&
  node.object.type === 'Identifier' &&
  node.object.name === 'module' &&
  node.property.name === 'exports'

/** Racine d'une chaîne `require('x').a.b(...)` (ou null). */
function requireRoot(node) {
  let current = node
  while (!isRequireCall(current)) {
    if (current?.type === 'MemberExpression') current = current.object
    else if (current?.type === 'CallExpression') current = current.callee
    else return null
  }
  return current
}

const JSON_ERROR = (spec) => ({ error: `require('${spec}') : import de JSON non converti` })

/** `./x` → `./x.js` / `./x/index.js` (ESM exige l'extension). Retourne `{ spec }` ou `{ error }`. */
function resolveSpecifier(spec, file) {
  if (!spec.startsWith('.')) return { spec }
  const base = path.resolve(path.dirname(file), spec)
  const ext = path.extname(spec)
  if (ext === '.json') return JSON_ERROR(spec)
  if (['.js', '.mjs', '.cjs'].includes(ext)) return { spec }
  if (fs.existsSync(`${base}.js`)) return { spec: `${spec}.js` }
  if (fs.existsSync(path.join(base, 'index.js'))) {
    return { spec: `${spec.replace(/\/$/, '')}/index.js` }
  }
  if (fs.existsSync(`${base}.json`)) return JSON_ERROR(spec)
  return { error: `require('${spec}') : module introuvable` }
}

/** Parcours avec parent. */
function traverse(node, parent, visit) {
  if (!node || typeof node.type !== 'string') return
  visit(node, parent)
  for (const key of Object.keys(node)) {
    const child = node[key]
    if (Array.isArray(child)) child.forEach((item) => traverse(item, node, visit))
    else if (child && typeof child === 'object') traverse(child, node, visit)
  }
}

const isPropertyName = (node, parent) =>
  (parent?.type === 'MemberExpression' && parent.property === node && !parent.computed) ||
  (parent?.type === 'Property' && parent.key === node && !parent.computed && !parent.shorthand)

class Conversion {
  constructor(source, file) {
    this.source = source
    this.file = file
    this.edits = []
    this.errors = []
    this.handled = new Set()
    this.counter = 0
    this.defaultExports = 0
    this.needsDirname = false
  }

  fail(node, reason) {
    this.errors.push({ line: acorn.getLineInfo(this.source, node.start).line, reason })
  }

  edit(node, text) {
    this.edits.push({ start: node.start, end: node.end, text })
  }

  specifier(call) {
    const resolved = resolveSpecifier(call.arguments[0].value, this.file)
    if (resolved.error) this.fail(call, resolved.error)
    this.handled.add(call.callee)
    return resolved.spec ?? call.arguments[0].value
  }

  tempName() {
    return `__cjs${this.counter++}`
  }
}

function destructuredNames(pattern) {
  const plain = pattern.properties.every(
    (prop) =>
      prop.type === 'Property' &&
      !prop.computed &&
      prop.key.type === 'Identifier' &&
      prop.value.type === 'Identifier'
  )
  if (!plain) return null
  return pattern.properties.map((prop) =>
    prop.key.name === prop.value.name ? prop.key.name : `${prop.key.name} as ${prop.value.name}`
  )
}

function declaratorToImport(ctx, kind, declarator) {
  const call = requireRoot(declarator.init)
  if (!call) return null
  const spec = ctx.specifier(call)
  const { id, init } = declarator
  if (init === call && id.type === 'Identifier') return `import ${id.name} from '${spec}'`
  const isBuiltin = spec.startsWith('node:') || BUILTINS.has(spec)
  const names = init === call && id.type === 'ObjectPattern' ? destructuredNames(id) : null
  if (names && isBuiltin) return `import { ${names.join(', ')} } from '${spec}'`
  const temp = ctx.tempName()
  const rest = ctx.source.slice(call.end, init.end)
  const target = ctx.source.slice(id.start, id.end)
  return `import ${temp} from '${spec}'\n${kind} ${target} = ${temp}${rest}`
}

function convertDeclaration(ctx, statement) {
  const lines = statement.declarations.map((d) => declaratorToImport(ctx, statement.kind, d))
  if (lines.every((line) => line === null)) return
  if (lines.some((line) => line === null)) {
    return ctx.fail(statement, 'déclaration mélangeant require() et autres initialisations')
  }
  ctx.edit(statement, lines.join('\n'))
}

const isShorthandObject = (right) =>
  right.type === 'ObjectExpression' &&
  right.properties.length > 0 &&
  right.properties.every(
    (prop) =>
      prop.type === 'Property' &&
      !prop.computed &&
      !prop.method &&
      prop.key.type === 'Identifier' &&
      prop.value.type === 'Identifier'
  )

function exportsFor(ctx, right) {
  const text = ctx.source.slice(right.start, right.end)
  if (!isShorthandObject(right)) return `export default ${text}`
  const names = right.properties.map((prop) =>
    prop.key.name === prop.value.name ? prop.key.name : `${prop.value.name} as ${prop.key.name}`
  )
  return `export { ${names.join(', ')} }\nexport default ${text}`
}

function convertExpression(ctx, statement) {
  const { expression } = statement
  if (isRequireCall(expression)) {
    return ctx.edit(statement, `import '${ctx.specifier(expression)}'`)
  }
  if (expression.type !== 'AssignmentExpression' || !isModuleExports(expression.left)) return
  if (expression.operator !== '=')
    return ctx.fail(statement, 'affectation composée de module.exports')
  ctx.handled.add(expression.left.object)
  if (++ctx.defaultExports > 1) return ctx.fail(statement, 'module.exports affecté plusieurs fois')
  ctx.edit(statement, exportsFor(ctx, expression.right))
}

function checkLeftovers(ctx, ast) {
  traverse(ast, null, (node, parent) => {
    if (node.type !== 'Identifier' || isPropertyName(node, parent) || ctx.handled.has(node)) return
    if (node.name === '__dirname' || node.name === '__filename') ctx.needsDirname = true
    else if (UNSUPPORTED_GLOBALS.has(node.name)) {
      ctx.fail(node, `usage de "${node.name}" non convertible (require dynamique, exports.x…)`)
    }
  })
}

const DIRNAME_HEADER =
  'const __filename = import.meta.filename\nconst __dirname = import.meta.dirname\n'

function applyEdits(ctx, ast) {
  const edits = [...ctx.edits]
  if (ctx.needsDirname) {
    const at = ast.body[0]?.start ?? 0
    edits.push({ start: at, end: at, text: DIRNAME_HEADER })
  }
  return edits
    .sort((a, b) => b.start - a.start)
    .reduce((text, e) => text.slice(0, e.start) + e.text + text.slice(e.end), ctx.source)
}

/**
 * Convertit un module CommonJS en ESM via l'AST. Ne produit jamais de fichier à moitié converti :
 * si un motif n'est pas géré, `errors` est renseigné et `source` reste l'original.
 * @returns {{ source: string, changed: boolean, errors: { line: number, reason: string }[] }}
 */
function cjsToEsm(source, file) {
  let ast
  try {
    ast = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true })
  } catch (error) {
    const reason = `syntaxe illisible : ${error.message}`
    return { source, changed: false, errors: [{ line: 1, reason }] }
  }
  const ctx = new Conversion(source, file)
  for (const statement of ast.body) {
    if (statement.type === 'VariableDeclaration') convertDeclaration(ctx, statement)
    else if (statement.type === 'ExpressionStatement') convertExpression(ctx, statement)
  }
  checkLeftovers(ctx, ast)
  if (ctx.errors.length > 0) return { source, changed: false, errors: ctx.errors }
  const next = applyEdits(ctx, ast)
  return { source: next, changed: next !== source, errors: [] }
}

module.exports = { cjsToEsm, resolveSpecifier }
