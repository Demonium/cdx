const fs = require('node:fs')
const path = require('node:path')
const { createContext } = require('../context')
const { loadModel } = require('../cds/model')
const { normalizeEntity, hashEntity } = require('../cds/normalize')
const { readManifest } = require('../gen/manifest')
const { syncEntities } = require('./sync')

const DEBOUNCE_MS = 300

async function staleEntities(root) {
  const manifest = await readManifest(root)
  const csn = await loadModel(root, { imported: true })
  return Object.entries(manifest.entities)
    .filter(
      ([fqn, entry]) =>
        !csn.definitions?.[fqn] || hashEntity(normalizeEntity(csn, fqn)) !== entry.modelHash
    )
    .map(([fqn]) => fqn)
}

async function syncStale(opts, root, out) {
  try {
    const stale = await staleEntities(root)
    if (stale.length === 0) return
    const ctx = createContext({ ...opts, watch: false }, { root })
    await syncEntities(ctx, stale)
    ctx.writer.printSummary()
  } catch (error) {
    out.error(error.message)
  }
}

/** Surveille db/**.cds et srv/**.cds ; ne synchronise que les entités dont le hash a changé. */
function runWatch(ctx) {
  const { root, out, opts } = ctx
  let timer
  const schedule = (_event, filename) => {
    if (!filename || !String(filename).endsWith('.cds')) return
    clearTimeout(timer)
    timer = setTimeout(() => syncStale(opts, root, out), DEBOUNCE_MS)
  }
  const watchers = ['db', 'srv']
    .filter((dir) => fs.existsSync(path.join(root, dir)))
    .map((dir) => fs.watch(path.join(root, dir), { recursive: true }, schedule))
  out.info('Surveillance de db/ et srv/ (Ctrl+C pour arrêter)…')
  return () => {
    clearTimeout(timer)
    watchers.forEach((watcher) => watcher.close())
  }
}

module.exports = { runWatch, staleEntities }
