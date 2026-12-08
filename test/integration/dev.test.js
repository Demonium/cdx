const { EventEmitter } = require('node:events')
const { createProject, removeProject, runCli } = require('../helpers/project')
const { startGateway, USER, PASSWORD, CLIENT } = require('../helpers/sapGateway')
const { createContext } = require('../../src/context')
const { runDev } = require('../../src/commands/dev')

const ENV_S4D = 'CDX_SAP_S4D_PASSWORD'
const ENV_S4Q = 'CDX_SAP_S4Q_PASSWORD'

/** Faux `cds watch` : on capture le CDS_CONFIG transmis, l'arrêt émet `exit`. */
function fakeWatch() {
  const spawned = []
  const spawnWatch = (_root, args, env) => {
    const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null, pid: 1 })
    spawned.push({ args, config: JSON.parse(env.CDS_CONFIG), child })
    return child
  }
  const killTree = (child) => {
    child.exitCode = 0
    child.emit('exit', 0)
  }
  return { spawned, spawnWatch, killTree }
}

async function waitFor(check, timeout = 8000) {
  const end = Date.now() + timeout
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error('condition non atteinte')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

const connectAdd = (root, name, url) =>
  runCli(root, ['connect', 'add', name, '--url', url, '--client', CLIENT, '--user', USER])
const importService = (root, name, service) =>
  runCli(root, ['connect', 'import', name, '--service', service, '--no-consumer'])

describe('cdx dev : cds watch + proxy OData', () => {
  let root
  let gateways = []
  let dev
  beforeEach(() => {
    root = createProject('dev')
  })
  afterEach(async () => {
    await dev?.stop()
    dev = undefined
    await Promise.all(gateways.map((gateway) => gateway.close()))
    gateways = []
    delete process.env[ENV_S4D]
    delete process.env[ENV_S4Q]
    removeProject(root)
  })

  test('redirige les services importés vers le proxy, qui ajoute auth et mandant', async () => {
    const gateway = await startGateway()
    gateways.push(gateway)
    process.env[ENV_S4D] = PASSWORD
    await connectAdd(root, 'S4D', gateway.url)
    expect((await importService(root, 'S4D', 'ZSALES_SRV')).status).toBe(0)
    const watch = fakeWatch()
    dev = await runDev(createContext({ proxyPort: 0, yes: true }, { root }), watch)

    expect(watch.spawned).toHaveLength(1)
    const service = `${dev.proxyUrl}/S4D/sap/opu/odata/sap/ZSALES_SRV`
    expect(watch.spawned[0].config.requires.ZSALES_SRV.credentials).toEqual({
      url: service,
      authentication: 'NoAuthentication'
    })
    expect(JSON.stringify(watch.spawned[0].config)).not.toContain(PASSWORD)

    const metadata = await fetch(`${service}/$metadata`, {
      headers: { Authorization: 'Basic ignoré' }
    })
    expect(metadata.status).toBe(200)
    expect(await metadata.text()).toContain('ZSALES_SRV')
    expect((await fetch(`${dev.proxyUrl}/S4D/sap/bc/adt/discovery`)).status).toBe(403)
    expect((await fetch(`${dev.proxyUrl}/NOPE/sap/opu/odata/sap/X`)).status).toBe(404)
  })

  test('système puis service ajoutés en cours d’exécution : rechargement à chaud', async () => {
    const [first, second] = await Promise.all([startGateway(), startGateway()])
    gateways.push(first, second)
    process.env[ENV_S4D] = PASSWORD
    await connectAdd(root, 'S4D', first.url)
    await importService(root, 'S4D', 'ZSALES_SRV')
    const watch = fakeWatch()
    dev = await runDev(createContext({ proxyPort: 0, yes: true }, { root }), {
      ...watch,
      pollMs: 50
    })
    const stock = `${dev.proxyUrl}/S4Q/sap/opu/odata/sap/ZSTOCK_SRV/$metadata`
    expect((await fetch(stock)).status).toBe(404)

    process.env[ENV_S4Q] = PASSWORD
    await connectAdd(root, 'S4Q', second.url)
    await waitFor(async () => (await fetch(stock)).status === 200)
    expect(watch.spawned).toHaveLength(1)

    await importService(root, 'S4Q', 'ZSTOCK_SRV')
    await waitFor(() => watch.spawned.length === 2)
    expect(watch.spawned[0].child.exitCode).toBe(0)
    const { requires } = watch.spawned[1].config
    expect(requires.ZSTOCK_SRV.credentials.url).toBe(
      `${dev.proxyUrl}/S4Q/sap/opu/odata/sap/ZSTOCK_SRV`
    )
    expect(requires.ZSALES_SRV.credentials.url).toContain('/S4D/')
  })

  test('mot de passe absent en non interactif : 502 explicite, rien n’est envoyé', async () => {
    const gateway = await startGateway()
    gateways.push(gateway)
    process.env[ENV_S4D] = PASSWORD
    await connectAdd(root, 'S4D', gateway.url)
    await importService(root, 'S4D', 'ZSALES_SRV')
    delete process.env[ENV_S4D]
    dev = await runDev(createContext({ proxyPort: 0, yes: true }, { root }), fakeWatch())
    const response = await fetch(`${dev.proxyUrl}/S4D/sap/opu/odata/sap/ZSALES_SRV/$metadata`)
    expect(response.status).toBe(502)
    expect((await response.json()).error.message).toContain(ENV_S4D)
  })

  test('cds watch qui s’arrête seul : proxy fermé, code de sortie propagé', async () => {
    const watch = fakeWatch()
    dev = await runDev(createContext({ proxyPort: 0, yes: true }, { root }), watch)
    const { proxyUrl } = dev
    watch.spawned[0].child.exitCode = 3
    watch.spawned[0].child.emit('exit', 3)
    await waitFor(async () => {
      try {
        await fetch(`${proxyUrl}/S4D/sap/opu/odata/x`)
        return false
      } catch {
        return true
      }
    })
    expect(process.exitCode).toBe(3)
    process.exitCode = undefined
    dev = undefined
  })
})
