const fs = require('node:fs')
const path = require('node:path')
const { assertCapProject } = require('../core/project')
const own = require('../../package.json')

const IMPORT_KEY = '#cds-models/*'
const IMPORT_TARGET = './@cds-models/*/index.js'
const GITIGNORE_ENTRY = '@cds-models'
const CDS_START = 'cds-serve'
// tsx résout les imports `./x.js` vers les fichiers `.ts`, ce que Node ne fait pas seul
const TS_START = 'node --import tsx node_modules/@sap/cds/bin/serve.js'

/** Versions alignées sur celles testées par cdx (source unique : son package.json). */
function devDependencies() {
  const tested = own.devDependencies
  return {
    '@cap-js/cds-typer': `^${tested['@cap-js/cds-typer']}`,
    '@cap-js/cds-types': `^${tested['@cap-js/cds-types']}`,
    '@types/node': '^24.0.0',
    tsx: '^4',
    typescript: `^${tested.typescript}`
  }
}

/** tsconfig compatible `cds add typescript`, avec allowJs pour migrer fichier par fichier. */
function defaultTsconfig() {
  return {
    compilerOptions: {
      target: 'ESNext',
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      esModuleInterop: true,
      forceConsistentCasingInFileNames: true,
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      sourceMap: true,
      allowJs: true,
      // TypeScript 6+ ne charge plus @types/* automatiquement
      // cds-types déclare lui-même `@sap/cds` : un mapping `paths` serait suivi au démarrage
      types: ['node', '@cap-js/cds-types'],
      paths: {
        [IMPORT_KEY]: ['./@cds-models/*']
      }
    },
    exclude: ['app', 'gen', 'node_modules']
  }
}

function readText(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
}

const sortedByKey = (object) =>
  Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)))

/** Complète package.json sans toucher à l'existant (indentation et fin de ligne conservées). */
function planPackage(root) {
  const before = readText(path.join(root, 'package.json'))
  const pkg = JSON.parse(before)
  const indent = before.match(/^(\s+)"/m)?.[1] ?? 2
  const next = {
    ...pkg,
    devDependencies: sortedByKey({ ...devDependencies(), ...pkg.devDependencies }),
    imports: { [IMPORT_KEY]: IMPORT_TARGET, ...pkg.imports }
  }
  // seul le script par défaut de CAP est remplacé : un `start` personnalisé est conservé
  if (pkg.scripts?.start === CDS_START) next.scripts = { ...pkg.scripts, start: TS_START }
  const after = JSON.stringify(next, null, indent) + (before.endsWith('\n') ? '\n' : '')
  return { path: 'package.json', before, after }
}

function planTsconfig(root, out) {
  const before = readText(path.join(root, 'tsconfig.json'))
  if (before !== null) {
    out.info('tsconfig.json existant conservé (vérifie strict, allowJs et paths vers #cds-models).')
    return null
  }
  const after = `${JSON.stringify(defaultTsconfig(), null, 2)}\n`
  return { path: 'tsconfig.json', before: null, after }
}

function planGitignore(root) {
  const before = readText(path.join(root, '.gitignore')) ?? ''
  if (before.split(/\r?\n/).includes(GITIGNORE_ENTRY)) return null
  const separator = before === '' || before.endsWith('\n') ? '' : '\n'
  return { path: '.gitignore', before, after: `${before}${separator}${GITIGNORE_ENTRY}\n` }
}

/**
 * `cdx add typescript` : prépare un projet CAP Node.js pour TypeScript strict
 * (cds-typer, cds-types, imports #cds-models, tsconfig, .gitignore). Idempotent, additif.
 */
async function runAddTypescript(ctx) {
  assertCapProject(ctx.root)
  const plans = [planPackage(ctx.root), planTsconfig(ctx.root, ctx.out), planGitignore(ctx.root)]
  const changes = plans.filter((plan) => plan && plan.after !== plan.before)
  ctx.out.title('cdx add typescript')
  for (const change of changes) {
    ctx.out.info(`  ${change.before === null ? '+' : '~'} ${change.path}`)
    if (!ctx.opts.dryRun) fs.writeFileSync(path.join(ctx.root, change.path), change.after, 'utf8')
  }
  if (changes.length === 0) ctx.out.success('TypeScript déjà configuré : aucun changement.')
  else if (ctx.opts.dryRun) ctx.out.warn('Mode --dry-run : aucun fichier écrit.')
  else ctx.out.success('Configuré. Lance "npm install" pour récupérer les dépendances.')
  return { changed: changes.length }
}

module.exports = { runAddTypescript, defaultTsconfig, devDependencies }
