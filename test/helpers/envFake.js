const fs = require('node:fs')
const path = require('node:path')

const DATABASES = ['sqlite', 'hana', 'hana-serverless', 'postgres']

/**
 * Faux `cds` : enregistre les commandes et imite `cds add <feature> --for <profil>`
 * (écrit dans package.json comme le vrai CLI). `failOn` fait échouer une commande.
 */
function createFakeCds(root, { failOn, help = '--for | -4 <profile>' } = {}) {
  const calls = []
  const pkgPath = path.join(root, 'package.json')
  const addFeature = (args) => {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
    pkg.cds ??= {}
    pkg.cds.requires ??= {}
    const key = `[${args[3]}]`
    pkg.cds.requires[key] ??= {}
    pkg.cds.requires[key][DATABASES.includes(args[1]) ? 'db' : 'auth'] = args[1]
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2))
    if (args[1] === 'xsuaa') {
      fs.writeFileSync(path.join(root, 'xs-security.json'), JSON.stringify({ scopes: [] }))
    }
    fs.writeFileSync(path.join(root, `added-${args[1]}.txt`), 'x')
  }
  const run = (args) => {
    calls.push(args)
    if (args[0] === 'add' && args[1] === '--help') return { ok: true, stdout: help, stderr: '' }
    if (failOn && args.join(' ').includes(failOn)) {
      return { ok: false, stdout: '', stderr: 'boom password: dev-only secret=abc' }
    }
    if (args[0] === 'add' && args[2] === '--for') addFeature(args)
    if (args[0] === 'env') return { ok: true, stdout: '{"kind":"x"}', stderr: '' }
    return { ok: true, stdout: '{}', stderr: '' }
  }
  return { run, calls }
}

module.exports = { createFakeCds }
