const acorn = require('acorn')

const ESM_NODES = new Set([
  'ImportDeclaration',
  'ExportNamedDeclaration',
  'ExportDefaultDeclaration',
  'ExportAllDeclaration'
])
const CJS_GLOBALS = new Set(['require', 'module', 'exports', '__dirname', '__filename'])

function parse(source, sourceType) {
  return acorn.parse(source, {
    ecmaVersion: 'latest',
    sourceType,
    allowHashBang: true,
    allowAwaitOutsideFunction: sourceType === 'module'
  })
}

/** Parcourt l'AST sans dépendance supplémentaire (acorn-walk) : clés d'enfants génériques. */
function walk(node, visit) {
  if (!node || typeof node.type !== 'string') return
  visit(node)
  for (const key of Object.keys(node)) {
    const child = node[key]
    if (Array.isArray(child)) child.forEach((item) => walk(item, visit))
    else if (child && typeof child === 'object') walk(child, visit)
  }
}

function collectEvidence(ast) {
  const evidence = { esm: false, cjsGlobals: new Set() }
  const declared = new Set()
  walk(ast, (node) => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier')
      declared.add(node.id.name)
    if (ESM_NODES.has(node.type)) evidence.esm = true
    if (node.type === 'MetaProperty' && node.meta.name === 'import') evidence.esm = true
    if (node.type === 'Identifier' && CJS_GLOBALS.has(node.name)) evidence.cjsGlobals.add(node.name)
  })
  const globals = evidence.cjsGlobals
  declared.forEach((name) => globals.delete(name))
  evidence.cjs = [...globals].some((name) => CJS_GLOBALS.has(name))
  return evidence
}

/**
 * Analyse la syntaxe réelle d'un fichier JavaScript.
 * @returns {{ syntax: 'esm'|'cjs'|'neutral'|'both'|'unparsable', cjsGlobals: string[] }}
 */
function analyzeSyntax(source) {
  let ast
  try {
    ast = parse(source, 'module')
  } catch {
    try {
      ast = parse(source, 'script')
    } catch {
      return { syntax: 'unparsable', cjsGlobals: [] }
    }
  }
  const { esm, cjs, cjsGlobals } = collectEvidence(ast)
  const syntax = esm && cjs ? 'both' : esm ? 'esm' : cjs ? 'cjs' : 'neutral'
  return { syntax, cjsGlobals: [...cjsGlobals].sort() }
}

module.exports = { analyzeSyntax, walk, parse }
