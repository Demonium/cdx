const fs = require('node:fs')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { CliError } = require('../core/errors')
const { assertCapProject } = require('../core/project')
const { findCdsBin } = require('../core/cdsRunner')
const { SYSTEMS_FILE, readSystems } = require('../connect/systems')
const { buildBindings, cdsOverrides } = require('../dev/routes')
const { createProxy, listen } = require('../dev/proxy')

const DEFAULT_PROXY_PORT = 4005
const MAX_PORT = 65535
const POLL_MS = 500
const DEBOUNCE_MS = 300

function assertPort(raw, option) {
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 0 || port > MAX_PORT) {
    throw new CliError(`${option} invalide : "${raw}" (0 à ${MAX_PORT}).`)
  }
  return port
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function deepMerge(base, extra) {
  const merged = { ...base }
  for (const [key, value] of Object.entries(extra)) {
    merged[key] = isObject(value) && isObject(base[key]) ? deepMerge(base[key], value) : value
  }
  return merged
}

/** CDS_CONFIG déjà défini par l'utilisateur : conservé, nos surcharges par-dessus. */
function cdsConfig(overrides, existing = process.env.CDS_CONFIG) {
  if (!existing) return JSON.stringify(overrides)
  try {
    return JSON.stringify(deepMerge(JSON.parse(existing), overrides))
  } catch {
    throw new CliError('CDS_CONFIG existant illisible (JSON attendu).')
  }
}

/** Systèmes (.cdx/systems.json) + services importés (cds.requires) → routes et surcharges. */
async function loadState(ctx, proxyUrl) {
  const systems = await readSystems(ctx.writer)
  const pkg = JSON.parse((await ctx.writer.read('package.json')) ?? '{}')
  const bindings = buildBindings(systems, pkg.cds?.requires, proxyUrl)
  return { systems, bindings, overrides: cdsOverrides(bindings) }
}

/** `cds watch` sans shell ; stdin fermé pour laisser la saisie des mots de passe à cdx. */
function spawnCdsWatch(root, args, env) {
  const bin = findCdsBin(root)
  if (!bin) throw new CliError('@sap/cds-dk introuvable : npm i -D @sap/cds-dk.')
  return spawn(process.execPath, [bin, 'watch', ...args], {
    cwd: root,
    env,
    shell: false,
    stdio: ['ignore', 'inherit', 'inherit']
  })
}

const exited = (child) => child.exitCode !== null || child.signalCode !== null

/** cds watch relance lui-même un `cds serve` : sous Windows, il faut tuer tout l'arbre. */
function killTree(child) {
  if (exited(child)) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { shell: false })
  } else child.kill('SIGTERM')
}

function describe(ctx, state) {
  for (const [name, system] of Object.entries(state.systems)) {
    const services = state.bindings.filter((b) => b.system === name).map((b) => b.service)
    const client = system.client ? ` (mandant ${system.client})` : ''
    const list = services.length > 0 ? services.join(', ') : 'aucun service importé'
    ctx.out.info(`  ${name} → ${system.url}${client} : ${list}`)
  }
}

/** Mots de passe : variable d'environnement, sinon saisie masquée gardée en mémoire. */
async function ensurePasswords(ctx, state, passwords) {
  const used = new Set(state.bindings.map((b) => b.system))
  for (const name of used) {
    const system = state.systems[name]
    if (process.env[system.passwordEnv] || passwords.has(name)) continue
    if (!ctx.prompter.interactive) {
      ctx.out.warn(`${name} : ${system.passwordEnv} non définie, ses appels répondront 502.`)
      continue
    }
    passwords.set(name, await ctx.prompter.password(`Mot de passe de ${system.user} (${name}) :`))
  }
}

/** Sondage (fs.watchFile) : fiable sous Windows et pour un fichier pas encore créé. */
function watchFiles(root, files, onChange, interval) {
  let timer
  const schedule = (current, previous) => {
    if (current.mtimeMs === previous.mtimeMs) return
    clearTimeout(timer)
    timer = setTimeout(onChange, DEBOUNCE_MS)
  }
  const absolute = files.map((file) => path.join(root, file))
  absolute.forEach((file) => fs.watchFile(file, { interval }, schedule))
  return () => {
    clearTimeout(timer)
    absolute.forEach((file) => fs.unwatchFile(file, schedule))
  }
}

/** Processus `cds watch`, relancé avec un nouveau CDS_CONFIG quand les services changent. */
function createWatchRunner(ctx, tools, onExit) {
  const args = ctx.opts.port ? ['--port', String(assertPort(ctx.opts.port, '--port'))] : []
  let child = null
  let expectedExit = false
  const start = (overrides) => {
    expectedExit = false
    const current = tools.spawnWatch(ctx.root, args, {
      ...process.env,
      CDS_CONFIG: cdsConfig(overrides)
    })
    current.once('exit', (code) => (expectedExit ? undefined : onExit(code)))
    child = current
  }
  const stop = () =>
    new Promise((resolve) => {
      expectedExit = true
      if (!child || exited(child)) return resolve()
      child.once('exit', () => resolve())
      tools.killTree(child)
    })
  const restart = async (overrides) => {
    await stop()
    start(overrides)
  }
  return { start, restart, stop }
}

/** Rechargement à chaud : routes du proxy toujours, cds watch seulement si un service change. */
function createReloader(ctx, live) {
  const apply = async () => {
    let next
    try {
      next = await loadState(ctx, live.proxyUrl)
    } catch (error) {
      return ctx.out.error(`Rechargement ignoré : ${error.message}`)
    }
    const servicesChanged = JSON.stringify(next.overrides) !== JSON.stringify(live.state.overrides)
    live.state = next
    ctx.out.info('Configuration SAP modifiée : routes du proxy rechargées.')
    describe(ctx, next)
    await ensurePasswords(ctx, next, live.passwords)
    if (servicesChanged) {
      ctx.out.info('Services importés modifiés : redémarrage de cds watch.')
      await live.runner.restart(next.overrides)
    }
  }
  let pending = Promise.resolve()
  return () => (pending = pending.then(apply))
}

async function startProxy(live, ctx, port) {
  const server = createProxy({
    getSystems: () => live.state.systems,
    getPassword: (name, system) => process.env[system.passwordEnv] || live.passwords.get(name),
    log: (line) => ctx.out.dim(`  [proxy] ${line}`)
  })
  try {
    live.proxyUrl = await listen(server, port)
  } catch (error) {
    throw new CliError(`Proxy impossible sur le port ${port} : ${error.message} (--proxy-port).`)
  }
  return server
}

/**
 * `cdx dev` : proxy OData local (préfixe /<SYSTEME> pour chaque système SAP enregistré) puis
 * `cds watch`, dont les services importés sont redirigés vers le proxy. Ajout d'un système ou
 * d'un service en cours d'exécution : routes rechargées à chaud, cds watch relancé au besoin.
 */
async function runDev(ctx, deps = {}) {
  assertCapProject(ctx.root)
  const tools = { spawnWatch: spawnCdsWatch, killTree, pollMs: POLL_MS, ...deps }
  const port = assertPort(ctx.opts.proxyPort ?? DEFAULT_PROXY_PORT, '--proxy-port')
  const live = { state: { systems: {}, bindings: [], overrides: {} }, passwords: new Map() }
  const server = await startProxy(live, ctx, port)
  let unwatch = () => {}
  const shutdown = async (code) => {
    unwatch()
    await live.runner.stop()
    const closed = new Promise((resolve) => server.close(resolve))
    server.closeAllConnections()
    await closed
    if (code) process.exitCode = code
  }
  live.runner = createWatchRunner(ctx, tools, shutdown)
  try {
    live.state = await loadState(ctx, live.proxyUrl)
    await ensurePasswords(ctx, live.state, live.passwords)
  } catch (error) {
    await shutdown()
    throw error
  }
  ctx.out.title('cdx dev')
  ctx.out.info(`  proxy OData : ${live.proxyUrl}/<SYSTEME>/sap/opu/odata…`)
  describe(ctx, live.state)
  try {
    live.runner.start(live.state.overrides)
  } catch (error) {
    await shutdown()
    throw error
  }
  const reload = createReloader(ctx, live)
  unwatch = watchFiles(ctx.root, ['package.json', SYSTEMS_FILE], reload, tools.pollMs)
  return { proxyUrl: live.proxyUrl, reload, stop: () => shutdown() }
}

module.exports = { runDev, cdsConfig, DEFAULT_PROXY_PORT }
