const path = require('node:path')
const prettier = require('prettier')

const OPTIONS = { semi: false, singleQuote: true, trailingComma: 'none', printWidth: 100 }
const PARSERS = { '.js': 'babel', '.ts': 'typescript', '.json': 'json' }

/** Formate JS/TS/JSON avec Prettier ; les autres types (cds, md) sont renvoyés tels quels. */
async function formatSource(filename, content) {
  const parser = PARSERS[path.extname(filename)]
  if (!parser) return content
  return prettier.format(content, { ...OPTIONS, parser })
}

module.exports = { formatSource, OPTIONS }
