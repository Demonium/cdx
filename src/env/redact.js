const MASK = '***'
const SECRET_KEY = /pass(word|wd)?|secret|token|credential|private.?key|certificate|api.?key/i
const INLINE_SECRET =
  /("?(?:pass(?:word|wd)?|secret|token|client_?secret|api_?key)"?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi

/** Copie profonde d'un objet où toute clé « sensible » est masquée. */
function redactValue(value) {
  if (Array.isArray(value)) return value.map(redactValue)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => {
      const scalar = inner === null || typeof inner !== 'object'
      return [key, scalar && SECRET_KEY.test(key) ? MASK : redactValue(inner)]
    })
  )
}

/** Masque dans un texte les valeurs sensibles connues et les motifs `password: xxx`. */
function redactText(text, secrets = []) {
  let result = String(text ?? '').replace(INLINE_SECRET, `$1${MASK}`)
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) result = result.split(secret).join(MASK)
  }
  return result
}

/** Mots de passe d'une spécification (à masquer partout dans les sorties). */
function specSecrets(spec) {
  return spec.auth.users.map((user) => user.password).filter(Boolean)
}

module.exports = { MASK, redactValue, redactText, specSecrets }
