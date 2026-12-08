const fs = require('node:fs')
const path = require('node:path')
const { assertCapProject } = require('../core/project')
const { detectProject } = require('../core/projectKind')
const { inspectSchemas } = require('../schema/inspect')

const JAVA_MARKERS = ['pom.xml', 'srv/pom.xml']

/** `cdx analyze` : état du projet CAP (runtime, modules, schémas CDS, accessibilité), sans rien écrire. */
async function buildReport(root) {
  const project = detectProject(root)
  const schemas = await inspectSchemas(root)
  const namespaces = [...new Set(schemas.flatMap((schema) => schema.namespaces))].sort()
  const java = JAVA_MARKERS.some((file) => fs.existsSync(path.join(root, file)))
  return {
    runtime: java ? 'java' : 'node',
    module: project.module,
    language: project.language,
    namespaces,
    schemas
  }
}

function printReport(ctx, report) {
  const { out } = ctx
  out.title('cdx analyze')
  out.info(
    `Runtime : ${report.runtime} — modules : ${report.module} — langage : ${report.language}`
  )
  out.info(`Namespaces : ${report.namespaces.join(', ') || '(aucun)'}`)
  out.title('Schémas CDS')
  if (report.schemas.length === 0) out.dim('  (aucun fichier .cds dans db/)')
  for (const schema of report.schemas) {
    const ns = schema.namespaces.join(', ') || '(sans namespace)'
    const flag = schema.reachable === 'missing' ? ' ⚠ non chargé' : ''
    out.info(
      `  ${schema.file}  [${schema.status}] ${ns} — ${schema.entities.length} entité(s)${flag}`
    )
  }
}

async function runAnalyze(ctx) {
  assertCapProject(ctx.root)
  const report = await buildReport(ctx.root)
  if (ctx.opts.json) ctx.out.raw(JSON.stringify(report, null, 2))
  else printReport(ctx, report)
  return report
}

module.exports = { runAnalyze, buildReport }
