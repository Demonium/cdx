/**
 * Arborescence des fichiers générés.
 * - `entity-folders` (nouveaux projets) : `src/<Entité>/{domain,repositories,services,generated,tests}`.
 * - `layered` (projets existants, tant qu'ils ne migrent pas) : `src/{domain,repositories,services}`.
 */
const LAYERED = 'layered'
const ENTITY_FOLDERS = 'entity-folders'
const LAYOUTS = [LAYERED, ENTITY_FOLDERS]

/** Un manifeste sans `layout` date d'avant les dossiers par entité. */
const layoutOf = (manifest) => manifest?.layout ?? LAYERED

/** Chemins des fichiers d'une entité ; l'extension suit `meta.lang` (`ts` → .ts, sinon .js). */
function pathsFor(meta, layout = LAYERED) {
  const c = meta.className
  const x = meta.lang === 'ts' ? 'ts' : 'js'
  if (layout === ENTITY_FOLDERS) {
    const base = `src/${c}`
    return {
      metadata: `${base}/generated/${c}.metadata.json`,
      domainGenerated: `${base}/generated/${c}.generated.${x}`,
      repositoryGenerated: `${base}/generated/${c}Repository.generated.${x}`,
      domain: `${base}/domain/${c}.${x}`,
      repository: `${base}/repositories/${c}Repository.${x}`,
      service: `${base}/services/${c}Service.${x}`,
      testDomain: `${base}/tests/${c}.test.${x}`,
      testService: `${base}/tests/${c}Service.test.${x}`,
      index: `${base}/index.${x}`
    }
  }
  return {
    metadata: `src/generated/metadata/${c}.metadata.json`,
    domainGenerated: `src/generated/domain/${c}.generated.${x}`,
    repositoryGenerated: `src/generated/repositories/${c}Repository.generated.${x}`,
    domain: `src/domain/${c}.${x}`,
    repository: `src/repositories/${c}Repository.${x}`,
    service: `src/services/${c}Service.${x}`,
    testDomain: `test/unit/${c}.test.${x}`,
    testService: `test/unit/${c}Service.test.${x}`,
    index: null
  }
}

/** Instruction d'import de BusinessError : `require` en JS, `import` en TypeScript. */
function errorsStatement(lang, specifier) {
  return lang === 'ts'
    ? `import BusinessError from '${specifier}'`
    : `const BusinessError = require('${specifier}')`
}

/** Spécificateurs d'import (sans extension) dont les templates ont besoin, selon le layout. */
function importsFor(className, layout = LAYERED, lang = 'js') {
  const base = layoutImports(className, layout)
  return {
    ...base,
    lang,
    // services/ et repositories/ sont voisins dans les deux layouts
    repository: `../repositories/${className}Repository`,
    testRepository:
      layout === ENTITY_FOLDERS
        ? `../repositories/${className}Repository`
        : `../../src/repositories/${className}Repository`,
    importErrors: errorsStatement(lang, base.errors),
    importTestErrors: errorsStatement(lang, base.testErrors)
  }
}

function layoutImports(className, layout) {
  const c = className
  if (layout === ENTITY_FOLDERS) {
    return {
      generatedDomain: `../generated/${c}.generated`,
      generatedRepository: `../generated/${c}Repository.generated`,
      domain: `../domain/${c}`,
      errors: '../../errors/BusinessError',
      testDomain: `../domain/${c}`,
      testService: `../services/${c}Service`,
      testErrors: '../../errors/BusinessError',
      containerRepository: `../${c}/repositories/${c}Repository`,
      containerService: `../${c}/services/${c}Service`,
      indexDomain: `../${c}/generated/${c}.generated`,
      indexRepository: `../${c}/generated/${c}Repository.generated`
    }
  }
  return {
    generatedDomain: `../generated/domain/${c}.generated`,
    generatedRepository: `../generated/repositories/${c}Repository.generated`,
    domain: `../domain/${c}`,
    errors: '../errors/BusinessError',
    testDomain: `../../src/domain/${c}`,
    testService: `../../src/services/${c}Service`,
    testErrors: '../../src/errors/BusinessError',
    containerRepository: `../repositories/${c}Repository`,
    containerService: `../services/${c}Service`,
    indexDomain: `./domain/${c}.generated`,
    indexRepository: `./repositories/${c}Repository.generated`
  }
}

/** Dossiers vides conservés par `init` (`.gitkeep`). */
function keepDirsFor(layout) {
  const common = ['src/adapters', 'test/integration']
  return layout === ENTITY_FOLDERS
    ? common
    : ['src/domain', 'src/repositories', 'src/services', ...common, 'test/unit']
}

module.exports = { LAYERED, ENTITY_FOLDERS, LAYOUTS, layoutOf, pathsFor, importsFor, keepDirsFor }
