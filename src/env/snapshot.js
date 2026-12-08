const fs = require('node:fs')
const path = require('node:path')

const IGNORED_DIRS = new Set(['node_modules', '.git', 'gen', 'dist', 'coverage'])
const MAX_FILES = 20000
const MAX_FILE_BYTES = 8 * 1024 * 1024

function walk(root, dir, visit) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(root, full, visit)
    else if (entry.isFile()) visit(full)
  }
}

/** Photographie les fichiers du projet (hors node_modules, gen, .git…) pour restauration. */
function snapshotProject(root) {
  const files = new Map()
  walk(root, root, (full) => {
    if (files.size >= MAX_FILES || fs.statSync(full).size > MAX_FILE_BYTES) return
    files.set(full, fs.readFileSync(full))
  })
  return { root, files }
}

function removeEmptyDirs(dir, keep) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || IGNORED_DIRS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    removeEmptyDirs(full, keep)
    if (!keep.has(full) && fs.readdirSync(full).length === 0) fs.rmdirSync(full)
  }
}

/** Restaure l'état photographié : contenus modifiés, fichiers supprimés, fichiers créés retirés. */
function restoreProject(snapshot) {
  const current = new Set()
  walk(snapshot.root, snapshot.root, (full) => current.add(full))
  for (const full of current) {
    if (!snapshot.files.has(full)) fs.rmSync(full, { force: true })
  }
  const keep = new Set()
  for (const [full, content] of snapshot.files) {
    fs.mkdirSync(path.dirname(full), { recursive: true })
    if (!current.has(full) || !fs.readFileSync(full).equals(content))
      fs.writeFileSync(full, content)
    for (let dir = path.dirname(full); dir.length > snapshot.root.length; dir = path.dirname(dir)) {
      keep.add(dir)
    }
  }
  removeEmptyDirs(snapshot.root, keep)
}

module.exports = { snapshotProject, restoreProject }
