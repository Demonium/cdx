const fs = require('node:fs')
const path = require('node:path')
const { scanModules } = require('./moduleScan')

function readPackage(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  } catch {
    return {}
  }
}

function languageOf(files) {
  const typescript = files.filter((file) => file.typescript).length
  if (typescript === 0) return 'javascript'
  return typescript === files.length ? 'typescript' : 'mixed'
}

/**
 * Photographie en lecture seule d'un projet CAP Node.js existant :
 * système de modules, langage, outillage TypeScript et templates.
 */
function detectProject(root) {
  const absolute = path.resolve(root)
  const pkg = readPackage(absolute)
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  const scan = scanModules(absolute)
  return {
    module: scan.kind,
    language: languageOf(scan.files),
    files: scan.files,
    templates: scan.templates,
    conflicts: scan.files.filter((file) => file.conflict),
    tooling: {
      tsconfig: fs.existsSync(path.join(absolute, 'tsconfig.json')),
      typescript: 'typescript' in deps,
      cdsTyper: '@cap-js/cds-typer' in deps,
      cdsTypes: '@cap-js/cds-types' in deps
    }
  }
}

module.exports = { detectProject }
