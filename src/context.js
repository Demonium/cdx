const path = require('node:path')
const out = require('./core/logger')
const { Writer } = require('./core/writer')
const { createPrompter } = require('./core/prompter')
const { assertNumericStrategy } = require('./core/validate')
const { resolveLanguage } = require('./gen/language')

/** Interactif si demandé, ou si un terminal est attaché (sauf --yes). */
function isInteractive(opts, stdin = process.stdin) {
  if (opts.interactive === true) return true
  if (opts.interactive === false) return false
  return Boolean(stdin.isTTY) && !opts.yes
}

/** Contexte partagé par toutes les commandes. `deps` permet d'injecter un prompter (tests). */
function createContext(opts = {}, deps = {}) {
  const root = path.resolve(deps.root ?? process.cwd())
  const lang = resolveLanguage(root, opts.lang)
  const writer =
    deps.writer ??
    new Writer({
      root,
      lang,
      dryRun: Boolean(opts.dryRun || opts.check),
      force: Boolean(opts.force),
      backup: opts.backup !== false
    })
  const prompter =
    deps.prompter ?? createPrompter({ interactive: isInteractive(opts), yes: opts.yes })
  return {
    root,
    opts,
    out,
    writer,
    prompter,
    manifest: null,
    lang,
    numericStrategy: assertNumericStrategy(opts.numericStrategy)
  }
}

module.exports = { createContext, isInteractive }
