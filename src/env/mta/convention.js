const { CliError } = require('../../core/errors')

const DEFAULT_PATTERN = 'envs/mta-{short}.mtaext'
const SEGMENT = '[A-Za-z0-9][A-Za-z0-9._-]{0,60}'
const MAX_DEPTH = 3
/** Chemin relatif au projet : dossiers simples puis un fichier `.mtaext` (jamais `..` ni absolu). */
const EXT_FILE = new RegExp(`^(${SEGMENT}/){0,${MAX_DEPTH - 1}}${SEGMENT}\\.mtaext$`)
const PATTERN = /^[A-Za-z0-9._{}/-]{1,100}$/

/** Nom court d'un profil CAP : dev, hybrid, qua, prod (sinon le nom du profil tel quel). */
const SHORT_BY_NAME = {
  dev: 'dev',
  development: 'dev',
  hybrid: 'hybrid',
  qua: 'qua',
  qa: 'qua',
  test: 'qua',
  staging: 'qua',
  prod: 'prod',
  production: 'prod'
}
const SHORT_BY_TYPE = {
  development: 'dev',
  hybrid: 'hybrid',
  test: 'qua',
  staging: 'qua',
  production: 'prod'
}

function shortName(profile) {
  const name = profile.name.toLowerCase()
  return SHORT_BY_NAME[name] ?? SHORT_BY_TYPE[profile.type] ?? name
}

/** Un `.mtaext` reste dans le projet (≤ 3 niveaux) : aucun chemin absolu, aucune traversée. */
function assertMtaextFile(file) {
  if (typeof file !== 'string' || !EXT_FILE.test(file)) {
    throw new CliError(
      `Chemin de .mtaext invalide : "${file}" (ex. envs/mta-qua.mtaext, dans le projet).`
    )
  }
  return file
}

/**
 * Fichier .mtaext d'un profil, de façon déterministe :
 * option explicite > correspondance déjà enregistrée au manifeste > motif (défaut `mta-{short}.mtaext`).
 */
function resolveMtaextFile(profile, { file, recorded, pattern = DEFAULT_PATTERN } = {}) {
  if (file) return assertMtaextFile(file)
  if (recorded) return assertMtaextFile(recorded)
  if (!PATTERN.test(pattern) || !pattern.includes('{short}') || !pattern.endsWith('.mtaext')) {
    throw new CliError(`Motif .mtaext invalide : "${pattern}" (ex. mta-{short}.mtaext).`)
  }
  return assertMtaextFile(pattern.replace('{short}', shortName(profile)))
}

module.exports = { resolveMtaextFile, assertMtaextFile, shortName, DEFAULT_PATTERN }
