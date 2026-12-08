const DEFAULT_DELIMITER = ';'

/** Découpe un CSV (guillemets, "" échappé, retours ligne dans les champs) en lignes de cellules. */
function parseCsv(text, delimiter) {
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"') quoted = true
    else if (char === delimiter) {
      row.push(cell)
      cell = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += char
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell])
  return rows.filter((r) => !(r.length === 1 && r[0] === ''))
}

function formatCell(value, delimiter) {
  const needsQuotes = /["\r\n]/.test(value) || value.includes(delimiter)
  return needsQuotes ? `"${value.replace(/"/g, '""')}"` : value
}

function serializeCsv(rows, delimiter) {
  const lines = rows.map((row) => row.map((cell) => formatCell(cell, delimiter)).join(delimiter))
  return `${lines.join('\n')}\n`
}

function detectDelimiter(text) {
  const header = text.split(/\r?\n/, 1)[0] ?? ''
  const semicolons = header.split(';').length
  return semicolons >= header.split(',').length ? DEFAULT_DELIMITER : ','
}

/**
 * Aligne un CSV existant sur les colonnes du schéma : colonnes ajoutées vides,
 * colonnes supprimées retirées, valeurs conservées par nom de colonne.
 */
function reconcileCsv(existing, columns) {
  if (existing === null || existing.trim() === '') {
    return serializeCsv([columns], DEFAULT_DELIMITER)
  }
  const delimiter = detectDelimiter(existing)
  const [header, ...rows] = parseCsv(existing, delimiter)
  const index = new Map(header.map((name, position) => [name.trim(), position]))
  const aligned = rows.map((row) =>
    columns.map((name) => (index.has(name) ? (row[index.get(name)] ?? '') : ''))
  )
  return serializeCsv([columns, ...aligned], delimiter)
}

const csvPathFor = (meta) =>
  `db/data/${meta.namespace ? `${meta.namespace}-` : ''}${meta.entityName}.csv`

/** Écrit (ou met à jour) db/data/<namespace>-<Entité>.csv à partir des colonnes du schéma. */
async function writeDataCsv(writer, meta) {
  const file = csvPathFor(meta)
  const next = reconcileCsv(await writer.read(file), meta.dataColumns)
  await writer.write(file, next, { mode: 'edit' })
  return file
}

module.exports = { parseCsv, serializeCsv, reconcileCsv, writeDataCsv, csvPathFor }
