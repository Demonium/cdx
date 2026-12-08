const { CliError } = require('./errors')

const AUTOCOMPLETE_PAGE_SIZE = 15

function missing(message) {
  return new CliError(
    `Information manquante en mode non interactif : ${message}. Utilise les options ou --interactive.`
  )
}

/** Prompter non interactif : renvoie les valeurs par défaut ou échoue. */
class SilentPrompter {
  constructor({ yes = false } = {}) {
    this.interactive = false
    this.yes = yes
  }

  async confirm(message, def = false) {
    return this.yes ? true : def
  }

  async select(message, choices, def) {
    if (def !== undefined) return def
    throw missing(message)
  }

  async input(message, def) {
    if (def !== undefined) return def
    throw missing(message)
  }

  async checkbox(message) {
    throw missing(message)
  }

  async password(message) {
    throw missing(message)
  }

  async autocomplete(message) {
    throw missing(message)
  }
}

/** Prompter interactif basé sur inquirer (chargé à la demande). */
class InquirerPrompter {
  constructor() {
    this.interactive = true
    this.yes = false
  }

  async ask(question) {
    const inquirer = require('inquirer')
    const { answer } = await inquirer.prompt([{ ...question, name: 'answer' }])
    return answer
  }

  confirm(message, def = true) {
    return this.ask({ type: 'confirm', message, default: def })
  }

  select(message, choices, def) {
    return this.ask({ type: 'list', message, choices, default: def })
  }

  checkbox(message, choices) {
    return this.ask({ type: 'checkbox', message, choices })
  }

  input(message, def, validate) {
    return this.ask({ type: 'input', message, default: def, validate })
  }

  /** Saisie masquée : la valeur n'est ni affichée ni conservée par la CLI. */
  password(message) {
    return this.ask({ type: 'password', message, mask: '*' })
  }

  /** Liste filtrée au fil de la frappe ; `source(saisie)` renvoie les choix correspondants. */
  autocomplete(message, source) {
    const inquirer = require('inquirer')
    inquirer.registerPrompt('autocomplete', require('inquirer-autocomplete-prompt'))
    return this.ask({
      type: 'autocomplete',
      message,
      pageSize: AUTOCOMPLETE_PAGE_SIZE,
      source: (_answers, typed) => source(typed ?? '')
    })
  }
}

function createPrompter({ interactive, yes }) {
  return interactive ? new InquirerPrompter() : new SilentPrompter({ yes })
}

module.exports = { createPrompter, SilentPrompter, InquirerPrompter }
