const fs = require('node:fs')
const path = require('node:path')
const YAML = require('yaml')
const { readManifest } = require('../../gen/manifest')
const { readBaseMta } = require('./base')
const { SECRET_KEY, SECRET_VALUE } = require('./options')

/** Parcourt clés et valeurs scalaires d'un document JS pour y détecter d'éventuels secrets. */
function findSecrets(value, trail = []) {
  if (Array.isArray(value)) return value.flatMap((item, i) => findSecrets(item, [...trail, i]))
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) => {
      const here = [...trail, key]
      return (SECRET_KEY.test(key) ? [here.join('.')] : []).concat(findSecrets(child, here))
    })
  }
  return typeof value === 'string' && SECRET_VALUE.test(value) ? [trail.join('.')] : []
}

const missingFrom = (items, known) =>
  (items ?? []).map((item) => item?.name).filter((name) => !known.includes(name))

/** Problèmes d'un .mtaext par rapport au mta.yaml de base ([] = valide). */
function validateExtension(root, file, base) {
  const text = fs.readFileSync(path.join(root, file), 'utf8')
  const doc = YAML.parseDocument(text)
  if (doc.errors.length > 0) return [`YAML invalide : ${doc.errors[0].message.split('\n')[0]}`]
  const data = doc.toJS() ?? {}
  const problems = []
  if (!data['_schema-version']) problems.push('_schema-version manquant')
  if (!data.ID) problems.push('ID manquant')
  else if (data.ID === base.id) problems.push(`ID identique à celui de ${base.file} (${base.id})`)
  if (data.extends !== base.id) {
    problems.push(`extends "${data.extends}" ≠ ID de ${base.file} "${base.id}"`)
  }
  const modules = missingFrom(
    data.modules,
    base.modules.map((m) => m.name)
  )
  const resources = missingFrom(
    data.resources,
    base.resources.map((r) => r.name)
  )
  if (modules.length) problems.push(`modules absents de ${base.file} : ${modules.join(', ')}`)
  if (resources.length)
    problems.push(`ressources absentes de ${base.file} : ${resources.join(', ')}`)
  const secrets = findSecrets(data)
  if (secrets.length) problems.push(`secret possible (à retirer) : ${secrets.join(', ')}`)
  return problems
}

/** Contrôles `doctor --environment <profil>` : manifeste, fichier, cohérence avec mta.yaml. */
async function checkEnvironment(root, profile) {
  const entry = (await readManifest(root)).environments?.[profile]
  if (!entry) {
    return [
      {
        ok: false,
        label: `Environnement "${profile}" absent du manifeste (add environment ${profile})`
      }
    ]
  }
  const checks = [{ ok: true, label: `Environnement "${profile}" → ${entry.mtaext} (manifeste)` }]
  const base = readBaseMta(root)
  if (!base) return [...checks, { ok: false, label: 'mta.yaml absent (cds add mta)' }]
  if (!fs.existsSync(path.join(root, entry.mtaext))) {
    return [
      ...checks,
      { ok: false, label: `${entry.mtaext} manquant (sync environment ${profile})` }
    ]
  }
  const problems = validateExtension(root, entry.mtaext, base)
  if (problems.length === 0)
    checks.push({ ok: true, label: `${entry.mtaext} valide (extends ${base.id})` })
  problems.forEach((problem) => checks.push({ ok: false, label: `${entry.mtaext} : ${problem}` }))
  return checks
}

module.exports = { validateExtension, checkEnvironment }
