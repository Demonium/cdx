const { createProject, removeProject, runCli, read, exists, write } = require('../helpers/project')

describe('cdx add typescript', () => {
  let root
  beforeEach(() => {
    root = createProject('ts-setup')
    write(
      root,
      'package.json',
      JSON.stringify(
        { name: 'p', dependencies: { '@sap/cds': '*' }, imports: { '#custom/*': './custom/*.js' } },
        null,
        4
      ) + '\n'
    )
  })
  afterEach(() => removeProject(root))

  it('configure package.json, tsconfig et .gitignore sans écraser l’existant', async () => {
    const { status } = await runCli(root, ['add', 'typescript'])
    expect(status).toBe(0)
    const pkg = JSON.parse(read(root, 'package.json'))
    expect(pkg.imports).toEqual({
      '#cds-models/*': './@cds-models/*/index.js',
      '#custom/*': './custom/*.js'
    })
    expect(Object.keys(pkg.devDependencies)).toEqual(
      expect.arrayContaining(['typescript', '@cap-js/cds-typer', '@cap-js/cds-types', 'tsx'])
    )
    expect(read(root, 'package.json')).toMatch(/^ {4}"name"/m)
    const tsconfig = JSON.parse(read(root, 'tsconfig.json'))
    expect(tsconfig.compilerOptions).toMatchObject({
      strict: true,
      allowJs: true,
      module: 'NodeNext',
      types: ['node', '@cap-js/cds-types']
    })
    expect(tsconfig.compilerOptions.paths).not.toHaveProperty(['@sap/cds'])
    expect(read(root, '.gitignore')).toContain('@cds-models')
  })

  it('est idempotent (test 40)', async () => {
    await runCli(root, ['add', 'typescript'])
    const files = ['package.json', 'tsconfig.json', '.gitignore']
    const snapshot = files.map((file) => read(root, file))
    const { status, stdout } = await runCli(root, ['add', 'typescript'])
    expect(status).toBe(0)
    expect(stdout).toContain('aucun changement')
    expect(files.map((file) => read(root, file))).toEqual(snapshot)
  })

  it.each([
    ['cds-serve', 'node --import tsx node_modules/@sap/cds/bin/serve.js'],
    ['node custom.js', 'node custom.js']
  ])('script start « %s » → « %s »', async (before, after) => {
    write(root, 'package.json', JSON.stringify({ name: 'p', scripts: { start: before } }))
    write(root, 'srv/index.cds', '')
    await runCli(root, ['add', 'typescript'])
    expect(JSON.parse(read(root, 'package.json')).scripts.start).toBe(after)
  })

  it('conserve un tsconfig existant', async () => {
    write(root, 'tsconfig.json', '{ "compilerOptions": { "strict": false } }')
    await runCli(root, ['add', 'typescript'])
    expect(read(root, 'tsconfig.json')).toBe('{ "compilerOptions": { "strict": false } }')
  })

  it('--dry-run n’écrit rien', async () => {
    await runCli(root, ['add', 'typescript', '--dry-run'])
    expect(exists(root, 'tsconfig.json')).toBe(false)
    expect(JSON.parse(read(root, 'package.json')).devDependencies).toBeUndefined()
  })
})
