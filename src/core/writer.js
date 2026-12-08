const fs = require('node:fs/promises')
const path = require('node:path')
const out = require('./logger')
const { formatSource } = require('./format')
const { renderDiff } = require('./diff')
const { resolveInProject, relativeTo } = require('./paths')
const { toEsm, toCjs, isEsmProject, withJsExtensions } = require('./esm')

const CHANGED = new Set(['created', 'updated', 'overwritten'])

async function readIfExists(file) {
  try {
    return await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

/**
 * Écriture sûre : dry-run, --force, sauvegardes .bak, diff, rollback.
 * Modes : `create` (n'écrase jamais sans force), `generated` (remplaçable),
 * `edit` (contenu calculé à partir de l'existant, diff + sauvegarde).
 */
class Writer {
  constructor({ root, lang = 'js', dryRun = false, force = false, backup = true, quiet = false }) {
    this.root = path.resolve(root)
    this.lang = lang
    this.dryRun = dryRun
    this.force = force
    this.backup = backup
    this.quiet = quiet
    this.results = []
    this.snapshots = new Map()
    this.esm = isEsmProject(this.root)
  }

  async read(relative) {
    return readIfExists(resolveInProject(this.root, relative))
  }

  async write(relative, content, { mode = 'create' } = {}) {
    const absolute = resolveInProject(this.root, relative)
    const source = this.adaptModules(absolute, content)
    const next = await formatSource(absolute, source)
    const current = await readIfExists(absolute)
    const status = this.decide(mode, current, next)
    if (status === 'updated' || status === 'overwritten')
      this.showDiff(relative, current, next, mode)
    if (CHANGED.has(status) && !this.dryRun) {
      await this.persist(absolute, current, next, mode)
    }
    this.results.push({ path: relative, status })
    return status
  }

  /**
   * `.js` : conversion CommonJS ↔ ESM selon le package.json. `.ts` : les templates sont écrits en
   * ESM ; un projet ESM (NodeNext) exige l'extension `.js` sur les imports relatifs.
   */
  adaptModules(absolute, content) {
    if (absolute.endsWith('.ts')) return this.esm ? withJsExtensions(content) : content
    if (!absolute.endsWith('.js')) return content
    return (this.esm ? toEsm : toCjs)(content)
  }

  decide(mode, current, next) {
    if (current === null) return 'created'
    if (current === next) return 'unchanged'
    if (mode === 'create') return this.force ? 'overwritten' : 'skipped'
    return 'updated'
  }

  showDiff(relative, current, next, mode) {
    if (this.quiet || mode === 'generated') return
    out.title(`Diff : ${relative}`)
    renderDiff(current, next).forEach((entry) =>
      entry.startsWith('+')
        ? out.added(entry)
        : entry.startsWith('-')
          ? out.removed(entry)
          : out.dim(entry)
    )
  }

  async persist(absolute, current, next, mode) {
    // .bak au premier contact seulement : conserve l'original, jamais un état intermédiaire,
    // et rien pour un fichier créé puis complété dans la même exécution
    const firstTouch = !this.snapshots.has(absolute)
    if (firstTouch) this.snapshots.set(absolute, current)
    await fs.mkdir(path.dirname(absolute), { recursive: true })
    if (firstTouch && current !== null && mode !== 'generated' && this.backup) {
      await fs.writeFile(`${absolute}.bak`, current, 'utf8')
    }
    await fs.writeFile(absolute, next, 'utf8')
  }

  /** Restaure l'état antérieur de tous les fichiers touchés par cette instance. */
  async rollback() {
    for (const [absolute, original] of this.snapshots) {
      if (original === null) await fs.rm(absolute, { force: true })
      else await fs.writeFile(absolute, original, 'utf8')
    }
    this.snapshots.clear()
  }

  changed() {
    return this.results.filter((result) => CHANGED.has(result.status))
  }

  hasChanges() {
    return this.changed().length > 0
  }

  printSummary() {
    const label = { created: '+', updated: '~', overwritten: '!', skipped: '=', unchanged: '·' }
    this.results.forEach(({ path: file, status }) => {
      const suffix = status === 'skipped' ? ' (existant, ignoré — utiliser --force)' : ''
      out.info(`  ${label[status]} ${status.padEnd(11)} ${file}${suffix}`)
    })
    if (this.dryRun) out.warn('Mode --dry-run : aucun fichier n’a été écrit.')
  }
}

module.exports = { Writer, readIfExists, relativeTo }
