const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('../core/errors')
const { assertCapProject } = require('../core/project')
const { isEsmProject } = require('../core/esm')
const { toPosix } = require('../core/paths')
const { readManifest } = require('../gen/manifest')
const { writeSharedGenerated } = require('../gen/scaffold')

const MODES = ['auto', 'esm', 'cjs']
const COMMON_FILES = [
  'src/errors/BusinessError.js',
  'src/adapters/CapErrorAdapter.js',
  'src/container.js'
]
const REGENERATED = ['src/generated/index.js', 'src/generated/container.generated.js']
const MARKER = '// cdx:'

function walkJs(dir, found = []) {
  if (!fs.existsSync(dir)) return found
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkJs(full, found)
    else if (entry.name.endsWith('.js')) found.push(full)
  }
  return found
}

/** Handlers srv/**.js créés par cdx (repérés à leurs marqueurs). */
function generatedHandlers(root) {
  return walkJs(path.join(root, 'srv'))
    .filter((file) => fs.readFileSync(file, 'utf8').includes(MARKER))
    .map((file) => toPosix(path.relative(root, file)))
}

async function trackedFiles(root) {
  const manifest = await readManifest(root)
  const fromManifest = Object.values(manifest.entities).flatMap((entity) => [
    ...entity.generatedFiles,
    ...entity.customFiles
  ])
  return [...new Set([...COMMON_FILES, ...fromManifest, ...generatedHandlers(root)])].filter(
    (file) => file.endsWith('.js') && !REGENERATED.includes(file)
  )
}

function resolveMode(ctx) {
  const mode = ctx.opts.to ?? 'auto'
  if (!MODES.includes(mode)) throw new CliError(`--to invalide : "${mode}" (${MODES.join('|')})`)
  const detected = isEsmProject(ctx.root)
  const esm = mode === 'auto' ? detected : mode === 'esm'
  if (esm !== detected) {
    ctx.out.warn(
      `--to ${mode} diffère du package.json ("type": ${detected ? '"module"' : 'absent'}) : ` +
        'adapte aussi ce champ, sinon Node ne chargera pas les fichiers.'
    )
  }
  return esm
}

/**
 * `cdx convert` : aligne les fichiers générés (ESM ou CommonJS) sur le
 * `"type"` du package.json (ou sur `--to esm|cjs`).
 */
async function runConvert(ctx) {
  assertCapProject(ctx.root)
  ctx.writer.esm = resolveMode(ctx)
  let converted = 0
  // index.js et container.generated.js sont reconstruits depuis le manifeste (jamais convertis)
  await writeSharedGenerated(ctx.writer, await readManifest(ctx.root))
  for (const file of await trackedFiles(ctx.root)) {
    const content = await ctx.writer.read(file)
    if (content === null) continue
    const mode = /(^|\/)generated\//.test(file) ? 'generated' : 'edit'
    const status = await ctx.writer.write(file, content, { mode })
    if (status === 'updated') converted++
  }
  ctx.out.title(`cdx convert → ${ctx.writer.esm ? 'ESM' : 'CommonJS'}`)
  ctx.out.success(`${converted} fichier(s) converti(s).`)
  if (ctx.writer.dryRun) ctx.out.warn('Mode --dry-run : aucun fichier écrit.')
  return converted
}

module.exports = { runConvert }
