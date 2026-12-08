const DEFAULT_UI5_VERSION = '1.120.0'
const LIBS = ['sap.m', 'sap.ui.core', 'sap.fe.templates']

/** Identifiant d'app UI5 : lettres/chiffres séparés par des points (ex. productmanagement.shop). */
function appIdFor(packageName, serviceDir) {
  const clean = (text) =>
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
  const head = clean(packageName) || 'app'
  const tail = clean(serviceDir) || 'service'
  return `${/^[a-z]/.test(head) ? head : `app${head}`}.${/^[a-z]/.test(tail) ? tail : `s${tail}`}`
}

/** Routes + cibles Fiori elements : un List Report et une Object Page par entité. */
function buildRouting(entities) {
  const routes = []
  const targets = {}
  entities.forEach((entity, index) => {
    const name = entity.name
    const list = `${name}List`
    const page = `${name}ObjectPage`
    routes.push({ pattern: index === 0 ? ':?query:' : `${name}:?query:`, name: list, target: list })
    routes.push({ pattern: `${name}({key}):?query:`, name: page, target: page })
    targets[list] = {
      type: 'Component',
      id: list,
      name: 'sap.fe.templates.ListReport',
      options: {
        settings: {
          contextPath: `/${name}`,
          variantManagement: 'Page',
          initialLoad: 'Enabled',
          navigation: { [name]: { detail: { route: page } } }
        }
      }
    }
    targets[page] = {
      type: 'Component',
      id: page,
      name: 'sap.fe.templates.ObjectPage',
      options: { settings: { contextPath: `/${name}` } }
    }
  })
  return { routes, targets }
}

function buildManifest({ appId, uri, entities, ui5Version = DEFAULT_UI5_VERSION }) {
  return {
    _version: '1.59.0',
    'sap.app': {
      id: appId,
      type: 'application',
      i18n: 'i18n/i18n.properties',
      title: '{{appTitle}}',
      description: '{{appDescription}}',
      applicationVersion: { version: '1.0.0' },
      dataSources: {
        mainService: { uri, type: 'OData', settings: { odataVersion: '4.0' } }
      }
    },
    'sap.ui': { technology: 'UI5', deviceTypes: { desktop: true, tablet: true, phone: true } },
    'sap.ui5': {
      flexEnabled: true,
      dependencies: {
        minUI5Version: ui5Version,
        libs: Object.fromEntries(LIBS.map((lib) => [lib, {}]))
      },
      contentDensities: { compact: true, cozy: true },
      models: {
        i18n: { type: 'sap.ui.model.resource.ResourceModel', uri: 'i18n/i18n.properties' },
        '': {
          dataSource: 'mainService',
          preload: true,
          settings: { operationMode: 'Server', autoExpandSelect: true, earlyRequests: true }
        }
      },
      routing: buildRouting(entities)
    },
    'sap.fiori': { registrationIds: [], archeType: 'transactional' }
  }
}

/**
 * Met à jour un manifest existant : seuls l'URI du service, les routes/cibles et les libs
 * requises sont réalignés ; tout le reste (titre, thèmes, réglages ajoutés à la main) est conservé.
 */
function mergeManifest(existing, generated) {
  const next = JSON.parse(JSON.stringify(existing))
  next['sap.app'] = next['sap.app'] ?? generated['sap.app']
  next['sap.app'].dataSources = {
    ...next['sap.app'].dataSources,
    mainService: generated['sap.app'].dataSources.mainService
  }
  next['sap.ui5'] = next['sap.ui5'] ?? generated['sap.ui5']
  next['sap.ui5'].routing = generated['sap.ui5'].routing
  next['sap.ui5'].dependencies = next['sap.ui5'].dependencies ?? generated['sap.ui5'].dependencies
  next['sap.ui5'].dependencies.libs = {
    ...generated['sap.ui5'].dependencies.libs,
    ...next['sap.ui5'].dependencies.libs
  }
  next['sap.ui5'].models = next['sap.ui5'].models ?? generated['sap.ui5'].models
  return next
}

module.exports = { buildManifest, mergeManifest, appIdFor, DEFAULT_UI5_VERSION }
