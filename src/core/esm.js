const fs = require('node:fs')
const path = require('node:path')

const HAS_EXTENSION = /\.(c|m)?(js|json)$/

/** `./Product.generated` → `./Product.generated.js` (ESM exige l'extension pour les imports relatifs). */
function esmSpecifier(specifier) {
  const relative = specifier.startsWith('.')
  return relative && !HAS_EXTENSION.test(specifier) ? `${specifier}.js` : specifier
}

const REQUIRE_DESTRUCTURED = /^const\s+(\{[^}]*\})\s*=\s*require\((['"])([^'"]+)\2\)\s*;?$/gm
const REQUIRE_DEFAULT = /^const\s+(\w+)\s*=\s*require\((['"])([^'"]+)\2\)\s*;?$/gm
const EXPORT_CLASS = /^module\.exports\s*=\s*class\b/gm
const EXPORT_OBJECT = /^module\.exports\s*=\s*\{([^}]*)\}\s*;?$/gm
const EXPORT_NAME = /^module\.exports\s*=\s*(\w+)\s*;?$/gm

/**
 * Convertit le CommonJS généré par les templates en ESM (projets `"type": "module"`).
 * Idempotent : un contenu déjà en ESM n'est pas modifié.
 */
function toEsm(source) {
  return source
    .replace(
      REQUIRE_DESTRUCTURED,
      (_m, names, _q, spec) => `import ${names} from '${esmSpecifier(spec)}'`
    )
    .replace(REQUIRE_DEFAULT, (_m, name, _q, spec) => `import ${name} from '${esmSpecifier(spec)}'`)
    .replace(EXPORT_CLASS, 'export default class')
    .replace(EXPORT_OBJECT, (_m, names) => `export {${names}}`)
    .replace(EXPORT_NAME, 'export default $1')
}

const IMPORT_DESTRUCTURED = /^import\s+(\{[^}]*\})\s+from\s+(['"])([^'"]+)\2\s*;?$/gm
const IMPORT_DEFAULT = /^import\s+(\w+)\s+from\s+(['"])([^'"]+)\2\s*;?$/gm
const EXPORT_DEFAULT_CLASS = /^export\s+default\s+class\b/gm
const EXPORT_NAMES = /^export\s+\{([^}]*)\}\s*;?$/gm
const EXPORT_DEFAULT_NAME = /^export\s+default\s+(\w+)\s*;?$/gm

/** `./Product.generated.js` → `./Product.generated` (retour au style CommonJS). */
function cjsSpecifier(specifier) {
  return specifier.startsWith('.') ? specifier.replace(/\.js$/, '') : specifier
}

/** Convertit l'ESM généré par cdx en CommonJS (projets sans `"type": "module"`). */
function toCjs(source) {
  return source
    .replace(
      IMPORT_DESTRUCTURED,
      (_m, names, _q, spec) => `const ${names} = require('${cjsSpecifier(spec)}')`
    )
    .replace(
      IMPORT_DEFAULT,
      (_m, name, _q, spec) => `const ${name} = require('${cjsSpecifier(spec)}')`
    )
    .replace(EXPORT_DEFAULT_CLASS, 'module.exports = class')
    .replace(EXPORT_NAMES, (_m, names) => `module.exports = {${names}}`)
    .replace(EXPORT_DEFAULT_NAME, 'module.exports = $1')
}

/** Le projet cible est-il en ESM (`"type": "module"`) ? */
function isEsmProject(root) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    return pkg.type === 'module'
  } catch {
    return false
  }
}

const RELATIVE_SPECIFIER = /(\b(?:from|import)\s*\(?\s*)(['"])(\.{1,2}\/[^'"]*)\2/g

/**
 * TypeScript en ESM (NodeNext) : `./x` → `./x.js` (le compilateur résout vers x.ts).
 * Idempotent : un spécificateur déjà muni d'une extension n'est pas modifié.
 */
function withJsExtensions(source) {
  return source.replace(
    RELATIVE_SPECIFIER,
    (_match, head, quote, spec) => `${head}${quote}${esmSpecifier(spec)}${quote}`
  )
}

module.exports = { toEsm, toCjs, isEsmProject, esmSpecifier, withJsExtensions }
