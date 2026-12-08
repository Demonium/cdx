const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const MAX_BUFFER = 256 * 1024 * 1024

function findCdsBin(root) {
  const candidates = [path.join(root, 'node_modules')]
  try {
    candidates.push(path.resolve(require.resolve('@sap/cds-dk/package.json'), '..', '..', '..'))
  } catch {
    // @sap/cds-dk absent du package : on retombera sur npx
  }
  return candidates
    .map((base) => path.join(base, '@sap', 'cds-dk', 'bin', 'cds.js'))
    .find((bin) => fs.existsSync(bin))
}

/** Compile `db srv` en CSN (équivalent de `npx cds compile db srv --to csn`). */
function compileCds(root) {
  const withApp = fs.existsSync(path.join(root, 'app', 'index.cds')) ? ['app'] : []
  const args = ['compile', 'db', 'srv', ...withApp, '--to', 'csn']
  const bin = findCdsBin(root)
  const result = bin
    ? spawnSync(process.execPath, [bin, ...args], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: MAX_BUFFER
      })
    : spawnSync('npx', ['--no-install', 'cds', ...args], {
        cwd: root,
        encoding: 'utf8',
        shell: true,
        maxBuffer: MAX_BUFFER
      })
  const output = `${result.stderr || ''}${result.status === 0 ? '' : result.stdout || ''}`.trim()
  return { ok: result.status === 0, output }
}

function runNpmScript(root, script) {
  const result = spawnSync('npm', ['run', script, '--silent'], {
    cwd: root,
    encoding: 'utf8',
    shell: true,
    maxBuffer: MAX_BUFFER
  })
  return { ok: result.status === 0, output: `${result.stdout || ''}${result.stderr || ''}`.trim() }
}

module.exports = { compileCds, runNpmScript, findCdsBin }
