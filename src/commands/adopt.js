const { CliError } = require('../core/errors')
const { assertCapProject } = require('../core/project')
const { detectProject } = require('../core/projectKind')
const { readManifest } = require('../gen/manifest')

const ADOPTION_PATH = '.cdx/adoption.json'

/** generated = régénérable ; custom = créé par l'outil puis édité ; external = code préexistant intouchable. */
function classify(file, manifest) {
  const owned = Object.values(manifest.entities)
  if (owned.some((entity) => entity.generatedFiles.includes(file.path))) return 'generated'
  if (owned.some((entity) => entity.customFiles.includes(file.path))) return 'custom'
  return 'external'
}

function diagnostic(project) {
  if (project.module === 'ambiguous') {
    const lines = project.conflicts.map((file) => `  - ${file.path} : ${file.conflict}`)
    return `Projet ambigu, aucune conversion silencieuse :\n${lines.join('\n')}`
  }
  const types = [...new Set(project.files.map((file) => file.declared))].sort().join(', ')
  return `Projet mixte (${types}), aucune conversion silencieuse : choisis un mode avec "migrate".`
}

/** Contenu déterministe (clés triées, aucun horodatage) pour que adopt soit idempotent. */
function buildAdoption(project, manifest) {
  const files = project.files.map((file) => ({
    path: file.path,
    module: file.declared,
    syntax: file.syntax,
    typescript: file.typescript,
    ownership: classify(file, manifest)
  }))
  return {
    version: 1,
    module: project.module,
    language: project.language,
    tooling: project.tooling,
    templates: project.templates,
    files
  }
}

/**
 * `cdx adopt` : analyse un projet CAP existant et enregistre sa classification
 * dans `.cdx/adoption.json`, sans toucher une seule ligne du code existant.
 */
async function runAdopt(ctx) {
  assertCapProject(ctx.root)
  const project = detectProject(ctx.root)
  if (project.module === 'mixed' || project.module === 'ambiguous') {
    throw new CliError(diagnostic(project), 2)
  }
  const adoption = buildAdoption(project, await readManifest(ctx.root))
  const status = await ctx.writer.write(ADOPTION_PATH, JSON.stringify(adoption, null, 2), {
    mode: 'generated'
  })
  ctx.out.title('cdx adopt')
  ctx.out.success(
    `Projet ${project.module.toUpperCase()} / ${project.language} : ${adoption.files.length} fichier(s) classé(s) (${status}).`
  )
  if (project.templates.length)
    ctx.out.info(`${project.templates.length} template(s) .ejs/.hbs ignoré(s).`)
  return { adoption, status }
}

module.exports = { runAdopt, ADOPTION_PATH, buildAdoption }
