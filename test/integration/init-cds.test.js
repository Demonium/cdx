const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { runCli, removeProject } = require('../helpers/project')
const { createContext } = require('../../src/context')
const { runInit } = require('../../src/commands/init')

const CDS_INIT_TIMEOUT = 120000

/** Dossier vide (pas un projet CAP), comme un dossier de travail contenant plusieurs projets. */
const emptyDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cdx-init-'))
const exists = (...parts) => fs.existsSync(path.join(...parts))

class ScriptedPrompter {
  constructor(answers) {
    this.interactive = true
    this.answers = [...answers]
  }

  async input() {
    return this.answers.shift()
  }
}

describe('cdx init <projet> : encapsule cds init', () => {
  let dir
  beforeEach(() => {
    dir = emptyDir()
  })
  afterEach(() => removeProject(dir))

  it(
    'crée le projet CAP avec cds init puis l’ossature cdx dans le nouveau dossier',
    async () => {
      const { status, stdout } = await runCli(dir, ['init', 'demo', '--add', 'sqlite'])
      expect(status).toBe(0)
      for (const entry of ['package.json', 'db', 'srv', 'src/container.js', '.cdx/manifest.json']) {
        expect(exists(dir, 'demo', entry)).toBe(true)
      }
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'demo', 'package.json'), 'utf8'))
      expect(JSON.stringify(pkg)).toContain('@cap-js/sqlite')
      expect(stdout).toContain('cd demo')
    },
    CDS_INIT_TIMEOUT
  )

  it(
    'demande le nom du projet en interactif hors d’un projet CAP',
    async () => {
      const prompter = new ScriptedPrompter(['agent-app'])
      const ctx = createContext({}, { root: dir, prompter })
      await runInit(ctx)
      expect(exists(dir, 'agent-app', 'srv')).toBe(true)
      expect(exists(dir, 'agent-app', '.cdx', 'manifest.json')).toBe(true)
    },
    CDS_INIT_TIMEOUT
  )

  it('refuse de créer un projet sans nom en mode non interactif', async () => {
    const { status, stdout } = await runCli(dir, ['init'])
    expect(status).not.toBe(0)
    expect(stdout).toContain('cdx init <projet>')
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('n’exécute pas cds init en --dry-run et affiche la commande prévue', async () => {
    const { status, stdout } = await runCli(dir, ['init', 'demo', '--add', 'hana,mta', '--dry-run'])
    expect(status).toBe(0)
    expect(stdout).toContain('cds init demo --nodejs --add hana,mta')
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it.each([
    ['un nom de projet invalide', ['init', '../evil']],
    ['un projet Java', ['init', 'demo', '--add', 'java']],
    ['une feature invalide', ['init', 'demo', '--add', 'hana;rm']]
  ])('refuse %s sans rien créer', async (_label, args) => {
    const { status } = await runCli(dir, args)
    expect(status).not.toBe(0)
    expect(fs.readdirSync(dir)).toEqual([])
  })
})
