const fs = require('node:fs')
const path = require('node:path')
const { ensureIndexUsing } = require('./srvCds')

const INDEX = 'index.cds'

/** Fichiers .cds du dossier `dir` (hors index) et sous-dossiers possédant déjà un index. */
function existingEntries(root, dir) {
  const abs = path.join(root, dir)
  if (!fs.existsSync(abs)) return []
  return fs
    .readdirSync(abs, { withFileTypes: true })
    .filter((e) => (e.isFile() && e.name.endsWith('.cds') && e.name !== INDEX) || e.isDirectory())
    .filter((e) => e.isFile() || fs.existsSync(path.join(abs, e.name, INDEX)))
    .map((e) => path.posix.join(dir, e.isFile() ? e.name : `${e.name}/${INDEX}`))
}

/**
 * Un index fraîchement créé masque les autres .cds du dossier (CAP ne charge alors que lui) :
 * on l'amorce avec les entrées déjà présentes.
 */
async function seedIndex(writer, dir) {
  const indexFile = `${dir}/${INDEX}`
  if ((await writer.read(indexFile)) !== null) return
  for (const entry of existingEntries(writer.root, dir)) {
    await ensureIndexUsing(writer, entry, indexFile)
  }
}

/**
 * Branche `cdsFile` dans la chaîne d'index : srv/catalog/products/products-service.cds
 * → srv/catalog/products/index.cds → srv/catalog/index.cds → srv/index.cds (idem pour db/).
 */
async function ensureIndexChain(writer, cdsFile, rootDir) {
  let current = cdsFile
  let dir = path.posix.dirname(cdsFile)
  while (dir === rootDir || dir.startsWith(`${rootDir}/`)) {
    const indexFile = `${dir}/${INDEX}`
    if (current !== indexFile) {
      await seedIndex(writer, dir)
      await ensureIndexUsing(writer, current, indexFile)
    }
    if (dir === rootDir) break
    current = indexFile
    dir = path.posix.dirname(dir)
  }
}

module.exports = { ensureIndexChain }
