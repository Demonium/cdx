const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const OUTPUT_DIRECTORY = '@cds-models'
const HINT = `npx @cap-js/cds-typer "*" --outputDirectory ${OUTPUT_DIRECTORY}`

/** Binaire de cds-typer installé dans le projet cible (jamais celui de la CLI), ou null. */
function findTyperCli(root) {
  try {
    const manifest = require.resolve('@cap-js/cds-typer/package.json', { paths: [root] })
    const { bin } = JSON.parse(fs.readFileSync(manifest, 'utf8'))
    const relative = typeof bin === 'string' ? bin : (bin?.['cds-typer'] ?? bin?.['cds-typer.js'])
    return relative ? path.join(path.dirname(manifest), relative) : null
  } catch {
    return null
  }
}

/**
 * Régénère `@cds-models/` (types des entités) à partir du modèle CDS, sans shell.
 * Retourne true si les types sont à jour ; sinon avertit sans faire échouer la génération.
 */
function refreshTypes(root, out) {
  const cli = findTyperCli(root)
  if (!cli) {
    out.warn(`@cap-js/cds-typer introuvable : lance "npm install" puis ${HINT}`)
    return false
  }
  const result = spawnSync(process.execPath, [cli, '*', '--outputDirectory', OUTPUT_DIRECTORY], {
    cwd: root,
    encoding: 'utf8'
  })
  if (result.status === 0) return true
  const reason = `${result.stderr || result.stdout}`.trim().split('\n')[0]
  out.warn(`cds-typer a échoué (${reason}) : lance ${HINT}`)
  return false
}

module.exports = { refreshTypes, findTyperCli, OUTPUT_DIRECTORY }
