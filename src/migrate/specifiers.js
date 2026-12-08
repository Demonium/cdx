const fs = require('node:fs')
const path = require('node:path')
const acorn = require('acorn')
const { walk } = require('../core/syntax')

const EXPLICIT_EXT = new Set(['.js', '.cjs', '.mjs', '.json'])

function parseTolerant(source) {
  const options = { ecmaVersion: 'latest', allowHashBang: true, allowAwaitOutsideFunction: true }
  try {
    return acorn.parse(source, { ...options, sourceType: 'module' })
  } catch {
    return acorn.parse(source, { ...options, sourceType: 'script' })
  }
}

const isStringLiteral = (node) => node?.type === 'Literal' && typeof node.value === 'string'

/** Littéraux de chemin : require('x'), import … from 'x', export … from 'x', import('x'). */
function specifierNodes(source) {
  const found = []
  walk(parseTolerant(source), (node) => {
    const isRequire =
      node.type === 'CallExpression' &&
      node.callee.name === 'require' &&
      node.arguments.length === 1
    if (isRequire && isStringLiteral(node.arguments[0])) found.push(node.arguments[0])
    const hasSource = ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration']
    if (hasSource.includes(node.type) && isStringLiteral(node.source)) found.push(node.source)
    if (node.type === 'ImportExpression' && isStringLiteral(node.source)) found.push(node.source)
  })
  return found
}

/** Fichier réel visé par un import relatif (ou null) ; `viaIndex` si résolu par `dossier/index.js`. */
function resolveFile(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec)
  const isFile = (file) => fs.existsSync(file) && fs.statSync(file).isFile()
  if (EXPLICIT_EXT.has(path.extname(spec)) && isFile(base)) return { file: base, viaIndex: false }
  if (isFile(`${base}.js`)) return { file: `${base}.js`, viaIndex: false }
  if (isFile(path.join(base, 'index.js')))
    return { file: path.join(base, 'index.js'), viaIndex: true }
  if (isFile(`${base}.json`)) return { file: `${base}.json`, viaIndex: false }
  return null
}

/** Nouveau spécificateur, en conservant le style de l'ancien (extension, import d'un dossier). */
function buildSpecifier(fromNew, resolved, target, original) {
  const dir = path.dirname(fromNew)
  const viaIndex = resolved.viaIndex && path.basename(target) === 'index.js'
  let relative = viaIndex ? path.relative(dir, path.dirname(target)) : path.relative(dir, target)
  relative = relative.split(path.sep).join('/') || '.'
  if (!EXPLICIT_EXT.has(path.extname(original))) relative = relative.replace(/\.js$/, '')
  return relative.startsWith('.') ? relative : `./${relative}`
}

/**
 * Réécrit les imports relatifs d'un fichier déplacé (ou important un fichier déplacé).
 * `moved` : Map(ancien chemin absolu → nouveau). Résolution faite sur l'état AVANT déplacement.
 */
function rewriteSpecifiers(source, fromOld, fromNew, moved) {
  const edits = []
  for (const node of specifierNodes(source)) {
    if (!node.value.startsWith('.')) continue
    const resolved = resolveFile(fromOld, node.value)
    if (!resolved) continue
    const target = moved.get(resolved.file) ?? resolved.file
    const next = buildSpecifier(fromNew, resolved, target, node.value)
    if (next !== node.value) {
      const quote = source[node.start]
      edits.push({ start: node.start, end: node.end, text: `${quote}${next}${quote}` })
    }
  }
  const rewritten = edits
    .sort((a, b) => b.start - a.start)
    .reduce((text, e) => text.slice(0, e.start) + e.text + text.slice(e.end), source)
  return { source: rewritten, changed: edits.length > 0 }
}

/** Imports relatifs qui ne mènent plus à un fichier existant (contrôle après migration). */
function unresolvedSpecifiers(file, source) {
  return specifierNodes(source)
    .filter((node) => node.value.startsWith('.') && !resolveFile(file, node.value))
    .map((node) => node.value)
}

module.exports = { rewriteSpecifiers, unresolvedSpecifiers, resolveFile }
