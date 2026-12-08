const fs = require('node:fs')
const path = require('node:path')
const { analyzeSchema } = require('./cdsEdit')
const { toPosix, FORBIDDEN_SEGMENTS } = require('../core/paths')

function walk(dir, found = []) {
  if (!fs.existsSync(dir)) return found
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (FORBIDDEN_SEGMENTS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, found)
    else if (entry.name.endsWith('.cds')) found.push(full)
  }
  return found
}

/** Découvre `db/**\/*.cds` avec namespace(s) et entités (analyse textuelle, validée ensuite par CSN). */
function discoverSchemas(root) {
  return walk(path.join(root, 'db'))
    .sort()
    .map((file) => {
      const analysis = analyzeSchema(fs.readFileSync(file, 'utf8'))
      return { file: toPosix(path.relative(root, file)), ...analysis }
    })
}

/** Regroupe les namespaces trouvés : [{ namespace, files: [...] }]. */
function groupByNamespace(schemas) {
  const groups = new Map()
  for (const schema of schemas) {
    for (const namespace of schema.namespaces) {
      if (!groups.has(namespace)) groups.set(namespace, [])
      groups.get(namespace).push(schema.file)
    }
  }
  return [...groups].map(([namespace, files]) => ({ namespace, files }))
}

/** Tous les .cds de db/ et srv/ (chemins absolus), pour charger le modèle complet. */
function listCdsFiles(root) {
  return [...walk(path.join(root, 'db')), ...walk(path.join(root, 'srv'))].sort()
}

module.exports = { discoverSchemas, groupByNamespace, listCdsFiles }
