const UNCOUNTABLE = new Set([
  'status',
  'news',
  'series',
  'data',
  'metadata',
  'address',
  'class',
  'access'
])
const IRREGULAR = { person: 'people', child: 'children', man: 'men', woman: 'women' }
const IRREGULAR_REVERSE = Object.fromEntries(
  Object.entries(IRREGULAR).map(([singular, plural]) => [plural, singular])
)

function splitWords(input) {
  return String(input)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
}

function singularizeWord(word) {
  const lower = word.toLowerCase()
  if (UNCOUNTABLE.has(lower) || lower.endsWith('ss') || lower.endsWith('us')) return word
  if (IRREGULAR_REVERSE[lower]) return IRREGULAR_REVERSE[lower]
  if (/ies$/i.test(word) && word.length > 3) return `${word.slice(0, -3)}y`
  if (/(s|x|z|ch|sh)es$/i.test(word)) return word.slice(0, -2)
  if (/s$/i.test(word)) return word.slice(0, -1)
  return word
}

function pluralizeWord(word) {
  const lower = word.toLowerCase()
  if (UNCOUNTABLE.has(lower) && !lower.endsWith('s')) return word
  if (IRREGULAR[lower]) return IRREGULAR[lower]
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`
  if (/(s|x|z|ch|sh)$/i.test(word)) return `${word}es`
  return `${word}s`
}

const capitalize = (word) => word.charAt(0).toUpperCase() + word.slice(1)
const pascalOf = (words) => words.map(capitalize).join('')
const camelOf = (words) => {
  const pascal = pascalOf(words)
  return pascal.charAt(0).toLowerCase() + pascal.slice(1)
}

function normalize(input) {
  const words = splitWords(input)
  if (words.length === 0) throw new TypeError(`Nom invalide : "${input}"`)
  const last = words.length - 1
  const singular = [...words.slice(0, last), singularizeWord(words[last])]
  const plural = [...words.slice(0, last), pluralizeWord(singular[last])]
  return {
    pascal: pascalOf(singular),
    camel: camelOf(singular),
    kebab: singular.map((w) => w.toLowerCase()).join('-'),
    plural: pascalOf(plural),
    pluralCamel: camelOf(plural),
    pluralKebab: plural.map((w) => w.toLowerCase()).join('-')
  }
}

module.exports = { normalize, splitWords, singularizeWord, pluralizeWord, capitalize }
