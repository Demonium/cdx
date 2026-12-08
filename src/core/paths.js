const path = require('node:path')
const { CliError } = require('./errors')

const FORBIDDEN_SEGMENTS = new Set(['node_modules', 'gen', '.git'])

function sameCase(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value
}

function toPosix(value) {
  return value.split(path.sep).join('/')
}

/** Résout `relative` dans `root` ; refuse toute sortie du projet ou zone interdite. */
function resolveInProject(root, relative) {
  if (typeof relative !== 'string' || relative.length === 0 || relative.includes('\0')) {
    throw new CliError(`Chemin invalide : "${relative}"`)
  }
  const absRoot = path.resolve(root)
  const absolute = path.resolve(absRoot, relative)
  const rel = path.relative(sameCase(absRoot), sameCase(absolute))
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new CliError(`Chemin hors du projet refusé : "${relative}"`)
  }
  if (rel.split(path.sep).some((segment) => FORBIDDEN_SEGMENTS.has(segment))) {
    throw new CliError(`Écriture interdite dans : "${relative}"`)
  }
  return absolute
}

function relativeTo(root, absolute) {
  return toPosix(path.relative(root, absolute))
}

module.exports = { resolveInProject, relativeTo, toPosix, FORBIDDEN_SEGMENTS }
