const fs = require('node:fs')
const path = require('node:path')
const { describeType } = require('../gen/entityMeta')
const { toPosix } = require('../core/paths')

/** `src` couvre les deux layouts ; les dossiers `generated` (remplaçables) sont ignorés. */
const SCAN_DIRS = ['src', 'srv', 'test']
const SKIPPED_DIRS = new Set(['node_modules', 'generated', 'errors', 'adapters'])
const SCAN_EXT = new Set(['.js', '.cds', '.ts', '.json'])

const fieldView = (field) => ({ ...field, name: undefined })
const same = (a, b) => JSON.stringify(fieldView(a)) === JSON.stringify(fieldView(b))
const label = (name, field) => `${name} : ${describeType({ ...field, name })}`

/** Compare deux métadonnées d'entité (précédente vs actuelle) champ par champ. */
function diffMetadata(previous, next) {
  const before = previous?.fields ?? {}
  const after = next.fields
  const names = (a, b) => Object.keys(a).filter((name) => !(name in b))
  return {
    added: names(after, before).map((name) => ({ name, text: label(name, after[name]) })),
    removed: names(before, after).map((name) => ({ name, text: label(name, before[name]) })),
    changed: Object.keys(after)
      .filter((name) => name in before && !same(before[name], after[name]))
      .map((name) => ({
        name,
        text: `${label(name, before[name])} → ${describeType({ ...after[name], name })}`,
        typeChanged:
          before[name].cdsType !== after[name].cdsType || before[name].kind !== after[name].kind
      }))
  }
}

function listFiles(dir, found = []) {
  if (!fs.existsSync(dir)) return found
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) listFiles(full, found)
    } else if (SCAN_EXT.has(path.extname(entry.name))) found.push(full)
  }
  return found
}

/** Cherche les usages (code personnalisé) d'un champ supprimé ou dont le type a changé. */
function findReferences(root, fieldNames) {
  if (fieldNames.length === 0) return []
  const patterns = fieldNames.map((name) => ({ name, re: new RegExp(`\\b${name}\\b`) }))
  const references = []
  for (const dir of SCAN_DIRS) {
    for (const file of listFiles(path.join(root, dir))) {
      fs.readFileSync(file, 'utf8')
        .split('\n')
        .forEach((text, index) => {
          patterns
            .filter(({ re }) => re.test(text))
            .forEach(({ name }) =>
              references.push({
                field: name,
                file: toPosix(path.relative(root, file)),
                line: index + 1
              })
            )
        })
    }
  }
  return references
}

function breakingFields(diff) {
  return [
    ...diff.removed.map((f) => f.name),
    ...diff.changed.filter((f) => f.typeChanged).map((f) => f.name)
  ]
}

function printDiff(out, fqn, diff, files) {
  out.title(`Entité modifiée : ${fqn}`)
  diff.added.forEach((f) => out.added(`+ champ ajouté      ${f.text}`))
  diff.changed.forEach((f) => out.info(`~ champ modifié     ${f.text}`))
  diff.removed.forEach((f) => out.removed(`- champ supprimé    ${f.text}`))
  if (files.length > 0) out.info('Fichiers à régénérer :')
  files.forEach((file) => out.info(`~ ${file}`))
}

module.exports = { diffMetadata, findReferences, breakingFields, printDiff }
