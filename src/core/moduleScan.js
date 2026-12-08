const fs = require('node:fs')
const path = require('node:path')
const { analyzeSyntax } = require('./syntax')
const { toPosix } = require('./paths')

const SCAN_DIRS = ['srv', 'src', 'db', 'test']
const IGNORED_DIRS = new Set([
  'node_modules',
  'gen',
  '@cds-models',
  'dist',
  'coverage',
  'app',
  '.cdx',
  '.git'
])
const TEMPLATE_EXT = new Set(['.ejs', '.hbs'])
const EXT_KIND = { '.mjs': 'esm', '.mts': 'esm', '.cjs': 'cjs', '.cts': 'cjs' }
const SCRIPT_EXT = new Set(['.js', '.ts', '.mjs', '.cjs', '.mts', '.cts'])

/** Type de module déclaré par le package.json le plus proche (règle de résolution de Node). */
function nearestPackageType(root, file, cache) {
  for (let dir = path.dirname(file); dir.startsWith(root); dir = path.dirname(dir)) {
    if (!cache.has(dir)) cache.set(dir, readPackageType(dir))
    if (cache.get(dir) !== undefined) return cache.get(dir)
    if (dir === root) break
  }
  return 'cjs'
}

function readPackageType(dir) {
  const file = path.join(dir, 'package.json')
  if (!fs.existsSync(file)) return undefined
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).type === 'module' ? 'esm' : 'cjs'
  } catch {
    return 'cjs'
  }
}

function collectFiles(root) {
  const found = []
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) visit(full)
      } else if (entry.isFile()) found.push(full)
    }
  }
  for (const sub of SCAN_DIRS) if (fs.existsSync(path.join(root, sub))) visit(path.join(root, sub))
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile()) found.push(path.join(root, entry.name))
  }
  return found
}

function describe(root, full, cache) {
  const ext = path.extname(full)
  const rel = toPosix(path.relative(root, full))
  if (TEMPLATE_EXT.has(ext)) return { path: rel, role: 'template' }
  if (!SCRIPT_EXT.has(ext) || full.endsWith('.d.ts')) return null
  const declared = EXT_KIND[ext] ?? nearestPackageType(root, full, cache)
  const typescript = ext.includes('ts')
  const analysis = typescript
    ? { syntax: 'neutral', cjsGlobals: [] }
    : analyzeSyntax(fs.readFileSync(full, 'utf8'))
  return { path: rel, role: 'script', declared, typescript, ...analysis }
}

/** Un fichier déclaré dans un mode mais écrit dans l'autre ne chargera pas sous Node. */
function conflict(file) {
  if (file.role !== 'script' || file.typescript) return null
  if (file.syntax === 'unparsable') return 'syntaxe illisible'
  if (file.syntax === 'both') return 'mélange import/export et require/module.exports'
  if (file.declared === 'cjs' && file.syntax === 'esm') return 'syntaxe ESM dans un module CommonJS'
  if (file.declared === 'esm' && file.syntax === 'cjs') return 'syntaxe CommonJS dans un module ESM'
  return null
}

function summarize(scripts) {
  const effective = scripts.filter((file) => !file.typescript || file.declared)
  const kinds = new Set(effective.map((file) => file.declared))
  if (effective.length === 0) return 'empty'
  if (scripts.some((file) => file.conflict)) return 'ambiguous'
  return kinds.size > 1 ? 'mixed' : [...kinds][0]
}

/**
 * Analyse en lecture seule le système de modules d'un projet CAP.
 * @returns {{ kind: 'cjs'|'esm'|'mixed'|'ambiguous'|'empty', files: object[], templates: string[] }}
 */
function scanModules(root) {
  const absolute = path.resolve(root)
  const cache = new Map()
  const described = collectFiles(absolute)
    .map((full) => describe(absolute, full, cache))
    .filter(Boolean)
    .sort((a, b) => a.path.localeCompare(b.path))
  const scripts = described
    .filter((file) => file.role === 'script')
    .map((file) => ({ ...file, conflict: conflict(file) }))
  return {
    kind: summarize(scripts),
    files: scripts,
    templates: described.filter((file) => file.role === 'template').map((file) => file.path)
  }
}

module.exports = { scanModules }
