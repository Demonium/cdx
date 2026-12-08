const { spawnSync } = require('node:child_process')
const { CliError } = require('../core/errors')
const { findCdsBin } = require('../core/cdsRunner')

const MAX_BUFFER = 64 * 1024 * 1024

/**
 * Lance `cds <args>` SANS shell : chaque argument est transmis séparément au processus,
 * aucune chaîne n'est interpolée (pas d'injection possible via profil, chemin ou option).
 */
function runCds(root, args, { env = {} } = {}) {
  const bin = findCdsBin(root)
  if (!bin) {
    throw new CliError(
      '@sap/cds-dk introuvable : installe-le dans le projet (npm i -D @sap/cds-dk).'
    )
  }
  if (!args.every((arg) => typeof arg === 'string' && !arg.includes('\0'))) {
    throw new CliError('Argument de commande cds invalide.')
  }
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    shell: false,
    maxBuffer: MAX_BUFFER,
    env: { ...process.env, ...env }
  })
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? ''
  }
}

module.exports = { runCds }
