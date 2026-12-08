const {
  createProject,
  removeProject,
  runCli,
  hashTree,
  read,
  exists
} = require('../helpers/project')

const ARGS = [
  'generate',
  'entity',
  'Hey',
  '--without-schema',
  '--fields',
  'name:String(50):required',
  '--aspects',
  'cuid',
  '--yes'
]

describe('generate entity --without-schema', () => {
  let root
  beforeEach(() => {
    root = createProject('without-schema')
  })
  afterEach(() => removeProject(root))

  it('déclare l’entité dans le service srv/ sans rien écrire sous db/', async () => {
    const dbSchemas = () =>
      Object.entries(hashTree(root)).filter(
        ([file]) => file.startsWith('db') && file.endsWith('.cds')
      )
    const dbBefore = dbSchemas()
    const { status } = await runCli(root, ARGS)
    expect(status).toBe(0)

    const service = read(root, 'srv/heys/heys-service.cds')
    expect(service).toContain('service HeysService')
    expect(service).toMatch(/entity Heys : cuid \{/)
    expect(service).not.toContain('projection on')
    expect(service).not.toMatch(/using \{ HeysService/)

    expect(dbSchemas()).toEqual(dbBefore)
  })

  it('génère les classes et reste synchronisé', async () => {
    expect((await runCli(root, ARGS)).status).toBe(0)
    expect(exists(root, 'src/domain/Hey.js')).toBe(true)
    expect(exists(root, 'src/services/HeyService.js')).toBe(true)
    expect(read(root, 'srv/heys/heys-service.js')).toContain('HeysService')
    expect((await runCli(root, ['sync', 'all', '--check'])).status).toBe(0)
  })

  it('refuse --schema en même temps', async () => {
    const { status } = await runCli(root, [...ARGS, '--schema', 'db/schema.cds'])
    expect(status).not.toBe(0)
  })
})
