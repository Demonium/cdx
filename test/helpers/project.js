const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const FIXTURE = path.join(__dirname, '..', '..', 'fixtures', 'cap-project')
const BIN = path.join(__dirname, '..', '..', 'bin', 'cdx.js')

/** Copie la fixture CAP dans un dossier temporaire isolé. */
function createProject(name = 'proj') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `cdx-${name}-`))
  fs.cpSync(FIXTURE, root, { recursive: true })
  return root
}

function removeProject(root) {
  fs.rmSync(root, { recursive: true, force: true })
}

/** Lance la CLI en processus (cwd = projet) et capture sortie + code de sortie. */
async function runCli(cwd, args) {
  const { buildProgram } = require('../../src/cli')
  const out = require('../../src/core/logger')
  const previous = process.cwd()
  let stdout = ''
  process.chdir(cwd)
  out.setSink((text) => {
    stdout += text
  })
  process.exitCode = undefined
  try {
    await buildProgram().parseAsync(['node', 'cdx', ...args])
  } finally {
    out.setSink((text) => process.stdout.write(text))
    process.chdir(previous)
  }
  const status = process.exitCode ?? 0
  process.exitCode = undefined
  return { status, stdout, stderr: '' }
}

/** Lance le vrai binaire dans un sous-processus (test de bout en bout). */
function runBinary(cwd, args) {
  const result = spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' }
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8')
const exists = (root, rel) => fs.existsSync(path.join(root, rel))
const write = (root, rel, content) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  fs.writeFileSync(path.join(root, rel), content)
}

/** Empreinte SHA-256 de chaque fichier du projet (prouve qu'une commande n'a rien écrit). */
function hashTree(root) {
  const hashes = {}
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) visit(full)
      else hashes[path.relative(root, full)] = hash(fs.readFileSync(full))
    }
  }
  visit(root)
  return hashes
}

const hash = (content) => require('node:crypto').createHash('sha256').update(content).digest('hex')

const FEATURE_ARGS = [
  'generate',
  'feature',
  'Product',
  '--entity',
  'Products',
  '--namespace',
  'training.catalog',
  '--service',
  'CatalogService',
  '--service-path',
  'srv/catalog',
  '--actions',
  'decreaseStock,increaseStock'
]

module.exports = {
  createProject,
  removeProject,
  runCli,
  runBinary,
  read,
  exists,
  write,
  hashTree,
  FEATURE_ARGS,
  BIN
}
