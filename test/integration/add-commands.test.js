const { buildProgram } = require('../../src/cli')
const {
  createProject,
  removeProject,
  runCli,
  FEATURE_ARGS,
  exists,
  read
} = require('../helpers/project')

const subcommands = (cmd) => cmd.commands.map((sub) => sub.name())

describe('arborescence des commandes (style cds)', () => {
  const program = buildProgram()
  const add = program.commands.find((cmd) => cmd.name() === 'add')

  it('expose `add` avec les briques CAP', () => {
    expect(subcommands(add)).toEqual(
      expect.arrayContaining(['entity', 'service', 'handler', 'feature', 'schema'])
    )
    for (const removed of ['action', 'crud', 'web', 'env']) {
      expect(subcommands(add)).not.toContain(removed)
    }
  })

  it('désigne le service CAP par `add service` et la couche applicative explicitement', () => {
    expect(subcommands(add)).toContain('application-service')
    expect(subcommands(add)).not.toContain('cds-service')
  })

  it('garde `generate` en alias déprécié et caché', () => {
    const generate = program.commands.find((cmd) => cmd.name() === 'generate')
    expect(generate._hidden).toBe(true)
    expect(subcommands(generate)).toContain('cds-service')
  })

  it('n’expose que init et add au premier niveau (generate est caché)', () => {
    expect(subcommands(program)).toEqual(expect.arrayContaining(['init', 'add']))
    for (const removed of ['adopt', 'watch', 'sync', 'doctor']) {
      expect(subcommands(program)).not.toContain(removed)
    }
  })
})

describe('add feature équivaut à generate feature', () => {
  let root
  beforeAll(() => {
    root = createProject('add')
  })
  afterAll(() => removeProject(root))

  it('génère la feature via `add`', async () => {
    const { status } = await runCli(root, ['add', ...FEATURE_ARGS.slice(1)])
    expect(status).toBe(0)
    expect(exists(root, 'src/domain/Product.js')).toBe(true)
    expect(read(root, 'srv/catalog/catalog-service.cds')).toContain('CatalogService')
  })
})
