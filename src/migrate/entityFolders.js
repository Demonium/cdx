const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('../core/errors')
const { detectProject } = require('../core/projectKind')
const { render } = require('../core/templates')
const { readManifest, saveManifest } = require('../gen/manifest')
const { writeSharedGenerated } = require('../gen/scaffold')
const { entityIndexContext } = require('../gen/generate')
const { LAYERED, ENTITY_FOLDERS, layoutOf, pathsFor } = require('../gen/layout')
const { rewriteSpecifiers, unresolvedSpecifiers } = require('./specifiers')
const { writeFile, printDiff, firstFailure, applyWithRollback } = require('./transaction')
const { syntaxValidator, compileValidator, loadValidator } = require('./validators')

const BACKUP_DIR = '.cdx/backups/migrate-entity-folders'
const MOVED_KEYS = [
  'domain',
  'repository',
  'service',
  'testDomain',
  'testService',
  'domainGenerated',
  'repositoryGenerated',
  'metadata'
]
const SHARED_GENERATED = ['src/generated/index.js', 'src/generated/container.generated.js']
const OLD_DIRS = [
  'src/domain',
  'src/repositories',
  'src/services',
  'src/generated/domain',
  'src/generated/repositories',
  'src/generated/metadata',
  'test/unit'
]

/** Fichiers d'entité à déplacer ancien → nouveau layout (refus si la destination existe déjà). */
function entityMoves(root, manifest) {
  const moves = []
  for (const entry of Object.values(manifest.entities)) {
    const meta = { className: entry.className }
    const from = pathsFor(meta, LAYERED)
    const to = pathsFor(meta, ENTITY_FOLDERS)
    for (const key of MOVED_KEYS) {
      if (!fs.existsSync(path.join(root, from[key]))) continue
      if (fs.existsSync(path.join(root, to[key]))) {
        throw new CliError(`Conflit : ${to[key]} existe déjà (rien n'a été modifié).`)
      }
      moves.push({ from: from[key], to: to[key] })
    }
  }
  return moves
}

/** Tout fichier à réécrire : déplacés, et fichiers (srv/, src/, test/…) important un fichier déplacé. */
function planFiles(root, moves) {
  const abs = (relative) => path.join(root, relative)
  const movedAbs = new Map(moves.map((move) => [abs(move.from), abs(move.to)]))
  const target = new Map(moves.map((move) => [move.from, move.to]))
  const scripts = detectProject(root)
    .files.filter((file) => !file.typescript && file.path.endsWith('.js'))
    .map((file) => file.path)
    .filter((file) => !SHARED_GENERATED.includes(file))
  const entries = []
  for (const from of new Set([...scripts, ...moves.map((move) => move.from)])) {
    const before = fs.readFileSync(abs(from), 'utf8')
    const to = target.get(from) ?? from
    const after = from.endsWith('.js')
      ? rewriteSpecifiers(before, abs(from), abs(to), movedAbs).source
      : before
    if (to !== from || after !== before) entries.push({ from, to, before, after })
  }
  return entries
}

function pruneEmptyDirs(root) {
  for (const dir of OLD_DIRS) {
    const full = path.join(root, dir)
    if (!fs.existsSync(full)) continue
    const names = fs.readdirSync(full)
    if (names.every((name) => name === '.gitkeep')) fs.rmSync(full, { recursive: true })
  }
}

function remapManifest(manifest, entries) {
  const remap = new Map(entries.map((entry) => [entry.from, entry.to]))
  manifest.layout = ENTITY_FOLDERS
  for (const entry of Object.values(manifest.entities)) {
    const mapped = (files) => files.map((file) => remap.get(file) ?? file)
    entry.generatedFiles = mapped(entry.generatedFiles)
    entry.customFiles = mapped(entry.customFiles)
    if (entry.components.length > 0) {
      const index = pathsFor({ className: entry.className }, ENTITY_FOLDERS).index
      entry.generatedFiles = [...new Set([...entry.generatedFiles, index])].sort()
    }
  }
}

async function applyEntityFolders(ctx, { manifest, entries }) {
  for (const entry of entries) {
    // suffixe .bak : un runner de tests ne doit pas découvrir les copies d'origine
    writeFile(ctx.root, `${BACKUP_DIR}/${entry.from}.bak`, entry.before)
    writeFile(ctx.root, entry.to, entry.after)
    if (entry.to !== entry.from) fs.rmSync(path.join(ctx.root, entry.from))
  }
  pruneEmptyDirs(ctx.root)
  remapManifest(manifest, entries)
  for (const entity of Object.values(manifest.entities)) {
    if (entity.components.length === 0) continue
    const { index } = pathsFor({ className: entity.className }, ENTITY_FOLDERS)
    const context = entityIndexContext(entity, entity.components)
    await ctx.writer.write(index, render('entity-index', context), { mode: 'generated' })
  }
  await writeSharedGenerated(ctx.writer, manifest)
  await saveManifest(ctx.writer, manifest)
}

/** Aucun import relatif ne doit pointer vers un fichier disparu. */
function referenceValidator(root, changes) {
  const broken = []
  for (const change of changes.filter((c) => c.path.endsWith('.js'))) {
    const file = path.join(root, change.path)
    if (!fs.existsSync(file)) continue
    unresolvedSpecifiers(file, fs.readFileSync(file, 'utf8')).forEach((spec) =>
      broken.push(`${change.path} → ${spec}`)
    )
  }
  return broken.length > 0 ? `imports non résolus : ${broken.join(', ')}` : null
}

const DEFAULT_VALIDATORS = [referenceValidator, syntaxValidator, compileValidator, loadValidator]

function preview(ctx, entries) {
  ctx.out.title(`cdx migrate --to entity-folders : ${entries.length} fichier(s)`)
  for (const entry of entries) {
    const moved = entry.to !== entry.from
    ctx.out.info(moved ? `  → ${entry.from}  ⇒  ${entry.to}` : `  ~ ${entry.from} (imports)`)
    if (ctx.opts.dryRun && entry.after !== entry.before)
      printDiff(ctx.out, entry.before, entry.after)
  }
}

/**
 * `cdx migrate --to entity-folders` : range les fichiers générés d'un projet existant dans
 * `src/<Entité>/{domain,repositories,services,generated,tests}` et réécrit tous les imports relatifs.
 */
async function runEntityFolders(ctx, { validators = DEFAULT_VALIDATORS } = {}) {
  const manifest = await readManifest(ctx.root)
  if (layoutOf(manifest) === ENTITY_FOLDERS) {
    ctx.out.success('Déjà au layout "dossier par entité" : aucun changement.')
    return { changed: 0 }
  }
  const entries = planFiles(ctx.root, entityMoves(ctx.root, manifest))
  preview(ctx, entries)
  if (ctx.opts.dryRun) return { changed: entries.length, dryRun: true }
  const indexes = Object.values(manifest.entities)
    .filter((entity) => entity.components.length > 0)
    .map((entity) => pathsFor({ className: entity.className }, ENTITY_FOLDERS).index)
  const changes = [
    ...entries.map((e) => ({ path: e.to })),
    ...[...SHARED_GENERATED, ...indexes].map((p) => ({ path: p }))
  ]
  await applyWithRollback(
    ctx,
    () => applyEntityFolders(ctx, { manifest, entries }),
    () => firstFailure(ctx.root, changes, validators)
  )
  ctx.out.success(`${entries.length} fichier(s) migré(s). Sauvegardes : ${BACKUP_DIR}/`)
  return { changed: entries.length }
}

module.exports = { runEntityFolders, BACKUP_DIR: BACKUP_DIR }
