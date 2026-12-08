/** Édition textuelle prudente de fichiers CDS (toute modification est validée par compilation). */

/** Remplace les commentaires par des espaces (mêmes offsets) pour pouvoir analyser le texte. */
function maskComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length))
}

function analyzeSchema(text) {
  const masked = maskComments(text)
  const namespaces = [...masked.matchAll(/^\s*namespace\s+([\w.]+)\s*;/gm)].map((m) => m[1])
  const contexts = [...masked.matchAll(/^\s*(?:context|service)\s+([\w.]+)/gm)].map((m) => m[1])
  const entities = [...masked.matchAll(/^\s*entity\s+(\w+)/gm)].map((m) => m[1])
  return { namespaces, contexts, entities, ambiguous: namespaces.length > 1 || contexts.length > 0 }
}

function parseUsingItems(raw) {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

const itemName = (item) => item.split(/\s+as\s+/)[0].trim()

function usingRegex(source) {
  const escaped = source.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  return new RegExp(`using\\s*\\{([^}]*)\\}\\s*from\\s*(['"])${escaped}\\2\\s*;?`)
}

function findUsing(text, source) {
  return maskComments(text).match(usingRegex(source))
}

function insertionPoint(masked) {
  const namespace = masked.match(/^\s*namespace\s+[\w.]+\s*;/m)
  return namespace ? namespace.index + namespace[0].length : 0
}

/** Ajoute `names` à `using { … } from '<source>'` sans jamais dupliquer l'import. */
function mergeUsing(text, names, source) {
  const match = findUsing(text, source)
  if (!match) {
    const at = insertionPoint(maskComments(text))
    const statement = `using { ${names.join(', ')} } from '${source}';`
    return at === 0
      ? `${statement}\n\n${text}`
      : `${text.slice(0, at)}\n\n${statement}${text.slice(at)}`
  }
  const items = parseUsingItems(match[1])
  const known = new Set(items.map(itemName))
  const missing = names.filter((name) => !known.has(itemName(name)))
  if (missing.length === 0) return text
  const merged = `using { ${[...items, ...missing].join(', ')} } from '${source}';`
  return text.slice(0, match.index) + merged + text.slice(match.index + match[0].length)
}

function hasUsingFor(text, source, name) {
  const match = findUsing(text, source)
  return Boolean(match) && parseUsingItems(match[1]).some((item) => itemName(item) === name)
}

function setNamespace(text, namespace) {
  return `namespace ${namespace};\n\n${text.trimStart()}`
}

function appendBlock(text, block) {
  return `${text.trimEnd()}\n\n${block}\n`
}

/** Index de l'accolade fermante correspondant à l'accolade ouvrante à `openIndex`. */
function matchingBrace(text, openIndex) {
  const masked = maskComments(text).replace(/'(?:[^'\\]|\\.)*'/g, (m) => ' '.repeat(m.length))
  let depth = 0
  for (let i = openIndex; i < masked.length; i++) {
    if (masked[i] === '{') depth++
    if (masked[i] === '}' && --depth === 0) return i
  }
  return -1
}

module.exports = {
  maskComments,
  analyzeSchema,
  mergeUsing,
  hasUsingFor,
  setNamespace,
  appendBlock,
  matchingBrace
}
