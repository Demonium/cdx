/** Diff ligne à ligne (LCS) — suffisant pour des fichiers sources de taille modérée. */
function lcsTable(a, b) {
  const table = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] =
        a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  return table
}

function diffLines(before, after) {
  const a = before.split('\n')
  const b = after.split('\n')
  const table = lcsTable(a, b)
  const result = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      result.push({ type: ' ', text: a[i] })
      i++
      j++
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      result.push({ type: '-', text: a[i++] })
    } else {
      result.push({ type: '+', text: b[j++] })
    }
  }
  while (i < a.length) result.push({ type: '-', text: a[i++] })
  while (j < b.length) result.push({ type: '+', text: b[j++] })
  return result
}

/** Rend uniquement les lignes modifiées, avec `context` lignes autour. */
function renderDiff(before, after, context = 2) {
  const entries = diffLines(before, after)
  const keep = new Set()
  entries.forEach((entry, index) => {
    if (entry.type === ' ') return
    const from = Math.max(0, index - context)
    const to = Math.min(entries.length - 1, index + context)
    for (let k = from; k <= to; k++) keep.add(k)
  })
  return entries.filter((_, index) => keep.has(index)).map((e) => `${e.type} ${e.text}`)
}

module.exports = { diffLines, renderDiff }
