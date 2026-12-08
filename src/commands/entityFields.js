const { validateField, ALL_TYPES, RELATION_TYPES } = require('../cds/fieldSpec')
const { assertIdentifier } = require('../core/validate')
const { CliError } = require('../core/errors')

const NUMERIC = ['Integer', 'Integer64', 'Decimal']

const asIdentifier = (value) => {
  try {
    assertIdentifier(value)
    return true
  } catch (error) {
    return error.message
  }
}

async function askRelation(prompter, field, entities) {
  const choices = entities.map((entity) => ({ name: entity.fqn, value: entity.fqn }))
  if (choices.length === 0)
    throw new CliError('Aucune entité cible disponible pour une association.')
  field.target = await prompter.select('Entité cible :', choices)
  field.cardinality = await prompter.select(
    'Cardinalité :',
    [
      { name: 'to one', value: 'one' },
      { name: 'to many', value: 'many' }
    ],
    'one'
  )
  if (field.type === 'Composition' && field.cardinality === 'many') {
    field.backlink = await prompter.input(
      'Backlink (association inverse dans la cible) :',
      undefined,
      asIdentifier
    )
  }
}

async function askTypeParams(prompter, field) {
  if (field.type === 'String') {
    field.length = Number(await prompter.input('Longueur :', '255'))
  } else if (field.type === 'Decimal') {
    field.precision = Number(await prompter.input('Précision :', '9'))
    field.scale = Number(await prompter.input('Échelle :', '2'))
  }
}

async function askDefault(prompter, field) {
  const raw = await prompter.input('Valeur par défaut (vide = aucune) :', '')
  if (raw === '') return
  if (field.type === 'Boolean') field.default = raw === 'true'
  else field.default = NUMERIC.includes(field.type) ? Number(raw) : raw
}

async function askField(prompter, entities, needsKey) {
  const name = await prompter.input('Ajouter un champ :', undefined, asIdentifier)
  const type = await prompter.select('Type CDS :', ALL_TYPES)
  const field = { name, type }
  if (RELATION_TYPES.includes(type)) await askRelation(prompter, field, entities)
  else await askTypeParams(prompter, field)
  field.required = await prompter.confirm('Champ obligatoire ?', false)
  if (needsKey) field.key = await prompter.confirm('Clé primaire ?', false)
  if (!RELATION_TYPES.includes(type)) await askDefault(prompter, field)
  return validateField(field)
}

/** Questionnaire interactif de définition des champs. */
async function askFields(prompter, { entities, needsKey }) {
  const fields = []
  do {
    fields.push(await askField(prompter, entities, needsKey))
  } while (await prompter.confirm('Ajouter un autre champ ?', true))
  return fields
}

module.exports = { askFields }
