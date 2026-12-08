const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('../core/errors')
const { compileCds } = require('../core/cdsRunner')
const { maskComments } = require('../cds/cdsEdit')
const { readManifest } = require('../gen/manifest')
const { writeScaffold } = require('../gen/scaffold')
const { checkEnvironment } = require('../env/mta/check')
const { checkSchemas } = require('../schema/inspect')

const MIN_NODE_MAJOR = 22

const exists = (root, rel) => fs.existsSync(path.join(root, rel))
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8')

function checkProject(root) {
  const checks = []
  const hasPkg = exists(root, 'package.json')
  const pkg = hasPkg ? JSON.parse(read(root, 'package.json')) : {}
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  checks.push({ ok: hasPkg, label: 'package.json présent' })
  checks.push({ ok: '@sap/cds' in deps, label: '@sap/cds déclaré dans package.json' })
  checks.push({ ok: exists(root, 'db'), label: 'Dossier db/ présent' })
  checks.push({ ok: exists(root, 'srv'), label: 'Dossier srv/ présent' })
  const major = Number(process.versions.node.split('.')[0])
  checks.push({
    ok: major >= MIN_NODE_MAJOR,
    label: `Node.js ${process.versions.node} (>= ${MIN_NODE_MAJOR} requis)`
  })
  return checks
}

function indexImports(root) {
  if (!exists(root, 'srv/index.cds')) return []
  const masked = maskComments(read(root, 'srv/index.cds'))
  return [...masked.matchAll(/using\s+from\s+['"]([^'"]+)['"]/g)].map((m) => m[1])
}

function checkIndex(root) {
  if (!exists(root, 'srv/index.cds'))
    return [{ ok: false, label: 'srv/index.cds manquant', fixable: true }]
  const imports = indexImports(root)
  const target = (i) => path.posix.join('srv', i.replace(/\.cds$/, ''))
  const missing = imports.filter(
    (i) => !exists(root, `${target(i)}.cds`) && !exists(root, `${target(i)}/index.cds`)
  )
  const duplicates = imports.filter((value, index) => imports.indexOf(value) !== index)
  return [
    {
      ok: missing.length === 0,
      label: missing.length
        ? `Import manquant dans srv/index.cds : ${missing.join(', ')}`
        : 'srv/index.cds valide'
    },
    {
      ok: duplicates.length === 0,
      label: duplicates.length
        ? `Imports en double dans srv/index.cds : ${duplicates.join(', ')}`
        : 'Aucun import en double'
    }
  ]
}

function checkContainer(root, x = 'js') {
  if (!exists(root, `src/container.${x}`))
    return [{ ok: false, label: `src/container.${x} manquant (lance init)`, fixable: true }]
  const content = read(root, `src/container.${x}`)
  const ok = content.includes('createGeneratedDependencies') && content.includes('createContainer')
  const generated = exists(root, `src/generated/container.generated.${x}`)
  return [
    {
      ok,
      label: ok
        ? 'Container valide'
        : 'Container sans createGeneratedDependencies / createContainer'
    },
    {
      ok: generated,
      label: generated
        ? `container.generated.${x} présent`
        : `src/generated/container.generated.${x} manquant`,
      fixable: !generated
    }
  ]
}

async function checkManifest(root) {
  const manifest = await readManifest(root)
  const missing = Object.values(manifest.entities).flatMap((e) =>
    [...e.generatedFiles, ...e.customFiles].filter((file) => !exists(root, file))
  )
  return [
    {
      ok: missing.length === 0,
      label: missing.length
        ? `Fichiers du manifeste manquants : ${missing.join(', ')}`
        : 'Fichiers du manifeste présents'
    }
  ]
}

function checkCompile(root) {
  const result = compileCds(root)
  return [
    {
      ok: result.ok,
      label: result.ok
        ? 'Modèle CDS compilable'
        : `Compilation CDS en échec : ${result.output.split('\n')[0]}`
    }
  ]
}

async function runDoctor(ctx) {
  const { root, out } = ctx
  const checks = [...checkProject(root)]
  if (exists(root, 'db') && exists(root, 'srv')) checks.push(...checkCompile(root))
  checks.push(
    ...checkIndex(root),
    ...checkContainer(root, ctx.lang),
    ...(await checkManifest(root))
  )
  checks.push(...(await checkSchemas(root)))
  if (ctx.opts.environment) checks.push(...(await checkEnvironment(root, ctx.opts.environment)))
  checks.forEach((c) => (c.ok ? out.success(c.label) : out.error(c.label)))
  if (ctx.opts.fix && checks.some((c) => !c.ok && c.fixable)) {
    ctx.manifest = await readManifest(root)
    await writeScaffold(ctx.writer, ctx.manifest)
    if (!exists(root, 'srv/index.cds')) await ctx.writer.write('srv/index.cds', '')
    out.info('Corrections non destructives appliquées (fichiers manquants créés).')
  }
  const failed = checks.filter((c) => !c.ok && !(ctx.opts.fix && c.fixable)).length
  if (failed > 0) throw new CliError(`${failed} vérification(s) en échec.`)
  return failed
}

module.exports = { runDoctor }
