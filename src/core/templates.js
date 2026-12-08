const fs = require('node:fs')
const path = require('node:path')
const Handlebars = require('handlebars')

const TEMPLATE_DIR = path.join(__dirname, '..', '..', 'templates')
const cache = new Map()

const hb = Handlebars.create()
hb.registerHelper('eq', (a, b) => a === b)
hb.registerHelper('json', (value) => JSON.stringify(value))
hb.registerHelper(
  'quote',
  (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
)

function compiled(name) {
  if (!cache.has(name)) {
    const source = fs.readFileSync(path.join(TEMPLATE_DIR, `${name}.hbs`), 'utf8')
    cache.set(name, hb.compile(source, { noEscape: true }))
  }
  return cache.get(name)
}

/** `templates/ts/<nom>.hbs` quand le contexte est TypeScript et que cette variante existe. */
function resolveName(name, context) {
  if (context?.lang !== 'ts') return name
  const variant = `ts/${name}`
  return fs.existsSync(path.join(TEMPLATE_DIR, `${variant}.hbs`)) ? variant : name
}

function render(name, context) {
  return compiled(resolveName(name, context))(context)
}

module.exports = { render, TEMPLATE_DIR }
