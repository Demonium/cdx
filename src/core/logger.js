const chalk = require('chalk')

const sink = { write: (text) => process.stdout.write(text) }

function line(text = '') {
  sink.write(`${text}\n`)
}

const out = {
  setSink(write) {
    sink.write = write
  },
  /** Exécute `fn` sans aucune sortie humaine (mode --json) puis rétablit la sortie précédente. */
  async silently(fn) {
    const previous = sink.write
    sink.write = () => {}
    try {
      return await fn()
    } finally {
      sink.write = previous
    }
  },
  raw: line,
  info: (text) => line(text),
  success: (text) => line(`${chalk.green('✔')} ${text}`),
  warn: (text) => line(`${chalk.yellow('⚠')} ${text}`),
  error: (text) => line(`${chalk.red('✘')} ${text}`),
  title: (text) => line(chalk.bold(text)),
  dim: (text) => line(chalk.gray(text)),
  added: (text) => line(chalk.green(text)),
  removed: (text) => line(chalk.red(text))
}

module.exports = out
