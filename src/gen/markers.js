const MARKER_PREFIX = '// cdx:'

/** Insère `snippet` juste avant la ligne portant le marqueur `// cdx:<name>`. */
function insertAtMarker(content, name, snippet) {
  const index = content.indexOf(`${MARKER_PREFIX}${name}`)
  if (index === -1) return { content, found: false }
  const lineStart = content.lastIndexOf('\n', index) + 1
  const block = snippet.endsWith('\n') ? snippet : `${snippet}\n`
  return { content: content.slice(0, lineStart) + block + content.slice(lineStart), found: true }
}

const hasAnyMarker = (content) => content.includes(MARKER_PREFIX)

function hasMarker(content, name) {
  return content.includes(`${MARKER_PREFIX}${name}`)
}

/** Ajoute `line` au marqueur d'imports sauf si `token` est déjà présent dans le fichier. */
function ensureImport(content, line, token) {
  if (content.includes(token)) return content
  return insertAtMarker(content, 'imports', line).content
}

/**
 * Lit le fichier existant (ou la base générée), applique `transform`, et écrit :
 * mode `create` pour un nouveau fichier (ou --force), `edit` (additif, avec diff + .bak) sinon.
 */
async function upsertFile(writer, relativePath, renderBase, transform) {
  const existing = await writer.read(relativePath)
  // Un fichier existant n'est jamais remplacé (même avec --force) : seuls des ajouts, sans perte
  // des méthodes / handlers / actions déjà présents. Sans marqueur, --force repart du modèle (.bak).
  const useBase = existing === null || (writer.force && !hasAnyMarker(existing))
  const content = transform(useBase ? renderBase() : existing)
  return writer.write(relativePath, content, { mode: useBase ? 'create' : 'edit' })
}

module.exports = { insertAtMarker, hasMarker, ensureImport, upsertFile }
