const cds = require('@sap/cds')
const { createGeneratedDependencies } = require('./generated/container.generated')

/** Racine de composition : point d’extension personnalisable (jamais écrasé par la CLI). */
async function createContainer() {
  const db = await cds.connect.to('db')
  const generated = await createGeneratedDependencies(db)

  return {
    db,
    ...generated
  }
}

module.exports = {
  createContainer
}
