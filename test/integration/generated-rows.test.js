const {
  createProject,
  removeProject,
  runCli,
  read,
  write,
  FEATURE_ARGS
} = require('../helpers/project')

const packageJson = (root) => JSON.parse(read(root, 'package.json'))

describe('classes générées : conversion rows ↔ classe', () => {
  const roots = []
  afterAll(() => roots.forEach(removeProject))

  it('génère fromRow / toRow en JavaScript et ajoute class-transformer au projet', async () => {
    const root = createProject('rows-js')
    roots.push(root)
    expect((await runCli(root, FEATURE_ARGS)).status).toBe(0)

    const generated = read(root, 'src/generated/domain/Product.generated.js')
    expect(generated).toContain("require('class-transformer')")
    expect(generated).toContain('static fromRow(row = {})')
    expect(generated).toContain('toRow()')
    expect(packageJson(root).dependencies['class-transformer']).toBe('^0.5.1')
  })

  it('génère fromRow / toRow en TypeScript', async () => {
    const root = createProject('rows-ts')
    roots.push(root)
    const pkg = packageJson(root)
    pkg.devDependencies = { ...pkg.devDependencies, typescript: '^7.0.0' }
    write(root, 'package.json', JSON.stringify(pkg))
    write(root, 'tsconfig.json', '{"compilerOptions":{"strict":true,"module":"NodeNext"}}')
    expect((await runCli(root, [...FEATURE_ARGS, '--lang', 'ts'])).status).toBe(0)

    const generated = read(root, 'src/generated/domain/Product.generated.ts')
    expect(generated).toContain(
      "import { plainToInstance, instanceToPlain } from 'class-transformer'"
    )
    expect(generated).toContain('static fromRow(row: Record<string, unknown> = {})')
    expect(generated).toContain('toRow(): Record<string, unknown>')
  })
})
