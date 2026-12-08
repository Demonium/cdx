const fs = require('node:fs')
const path = require('node:path')
const { discoverSchemas } = require('../cds/discover')
const { readManifest } = require('../gen/manifest')
const { indexImportPath, indexReferences } = require('../gen/srvCds')

const read = (root, relative) => {
  const file = path.join(root, relative)
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
}

/**
 * Un schéma est-il chargé par `cds compile db` ?
 * - `index` : c'est un index ; `indexed` : référencé de proche en proche jusqu'à db/index.cds ;
 * - `implicit` : directement sous db/ sans index (CAP charge alors tous les .cds du dossier) ;
 * - `missing` : jamais chargé (sous-dossier non référencé, ou index qui l'ignore).
 */
function reachability(root, file) {
  if (path.posix.basename(file) === 'index.cds' && file === 'db/index.cds') return 'index'
  let current = file
  let dir = path.posix.dirname(file)
  while (dir === 'db' || dir.startsWith('db/')) {
    const indexFile = `${dir}/index.cds`
    const indexText = current === indexFile ? null : read(root, indexFile)
    if (current !== indexFile) {
      if (indexText === null) return dir === 'db' && current === file ? 'implicit' : 'missing'
      if (!indexReferences(indexText, indexImportPath(indexFile, current))) return 'missing'
    }
    if (dir === 'db') return 'indexed'
    current = indexFile
    dir = path.posix.dirname(dir)
  }
  return 'missing'
}

/** Schémas de db/ : namespaces, entités, statut au manifeste (défaut `custom`) et atteignabilité. */
async function inspectSchemas(root) {
  const manifest = await readManifest(root)
  return discoverSchemas(root).map((schema) => ({
    file: schema.file,
    namespaces: schema.namespaces,
    entities: schema.entities,
    ambiguous: schema.ambiguous,
    status: manifest.schemas?.[schema.file]?.status ?? 'custom',
    reachable: reachability(root, schema.file)
  }))
}

/** Contrôles `doctor` : schémas du manifeste présents, au bon namespace, et réellement chargés. */
async function checkSchemas(root) {
  const manifest = await readManifest(root)
  const found = new Map((await inspectSchemas(root)).map((schema) => [schema.file, schema]))
  const checks = []
  for (const [file, entry] of Object.entries(manifest.schemas ?? {})) {
    const schema = found.get(file)
    if (!schema) {
      checks.push({ ok: false, label: `Schéma ${file} enregistré au manifeste mais absent de db/` })
    } else if (entry.namespace && !schema.namespaces.includes(entry.namespace)) {
      checks.push({
        ok: false,
        label: `${file} : namespace ${entry.namespace} introuvable (modifié ?)`
      })
    } else {
      checks.push({ ok: true, label: `Schéma ${file} [${entry.status}] présent` })
    }
  }
  for (const schema of found.values()) {
    if (schema.reachable === 'missing') {
      checks.push({
        ok: false,
        label: `${schema.file} n'est référencé par aucun index (non chargé par CAP)`
      })
    }
  }
  return checks
}

module.exports = { inspectSchemas, reachability, checkSchemas }
