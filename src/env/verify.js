const { redactText } = require('./redact')

const kindOf = (stdout) => {
  try {
    const value = JSON.parse(stdout)
    return value === null || value === undefined ? 'aucune' : (value.kind ?? 'défini')
  } catch {
    return 'illisible'
  }
}

/**
 * Validation après génération. `critical` : un échec annule l'opération (config cassée).
 * Les secrets éventuels de `--resolve-bindings` ne sont jamais conservés ni affichés.
 */
function verifyEnvironment({ profile, run, skipBuild = false, secrets = [] }) {
  const profileArgs = ['--profile', profile]
  const steps = [
    {
      name: 'requires.db',
      args: ['env', 'requires.db', ...profileArgs, '--json'],
      critical: true,
      summary: kindOf
    },
    {
      name: 'requires.auth',
      args: ['env', 'requires.auth', ...profileArgs, '--json'],
      critical: true,
      summary: kindOf
    },
    {
      name: 'requires (bindings résolus)',
      args: ['env', 'requires', ...profileArgs, '--resolve-bindings', '--json'],
      critical: true,
      summary: () => 'ok (contenu masqué)'
    },
    { name: 'compile srv', args: ['compile', 'srv'], critical: false, summary: () => 'ok' }
  ]
  if (!skipBuild) {
    steps.push({
      name: 'build',
      args: ['build', ...profileArgs],
      critical: false,
      summary: () => 'ok'
    })
  }
  return steps.map((step) => {
    const result = run(step.args)
    const detail = result.ok
      ? step.summary(result.stdout)
      : redactText(result.stderr || result.stdout, secrets)
          .trim()
          .split('\n')
          .slice(0, 6)
          .join('\n')
    return { name: step.name, ok: result.ok, critical: step.critical, detail }
  })
}

module.exports = { verifyEnvironment }
