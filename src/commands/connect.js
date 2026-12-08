const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { CliError } = require('../core/errors')
const { assertCapProject } = require('../core/project')
const { runCds } = require('../env/exec')
const {
  SYSTEMS_FILE,
  assertSystemName,
  buildSystem,
  readSystems,
  saveSystem
} = require('../connect/systems')
const { listServices, fetchMetadata } = require('../connect/catalog')
const { generateConsumer } = require('../connect/consumer')

const VERSIONS = { all: ['v2', 'v4'], v2: ['v2'], v4: ['v4'] }
const IMPORT_FORMATS = new Set(['cds', 'csn', 'json'])
const DEV_PROFILE = '[development]'

/** Champ demandé en interactif s'il manque, sinon erreur explicite. */
async function ask(ctx, value, question, option) {
  if (value !== undefined) return value
  if (!ctx.prompter.interactive) throw new CliError(`Option ${option} manquante.`)
  return (await ctx.prompter.input(question)).trim() || undefined
}

/** Champ facultatif : demandé en interactif s'il manque, sinon absent. */
async function askOptional(ctx, value, question) {
  if (value !== undefined || !ctx.prompter.interactive) return value
  return (await ctx.prompter.input(question)).trim() || undefined
}

/** `cdx connect add <SYSTEME>` : enregistre un système SAP (sans mot de passe). */
async function runConnectAdd(ctx, rawName) {
  assertCapProject(ctx.root)
  const name = assertSystemName(rawName)
  const url = await ask(ctx, ctx.opts.url, 'URL du système (https://hôte:port) :', '--url')
  const client = await askOptional(ctx, ctx.opts.client, 'Mandant (3 chiffres, vide si aucun) :')
  const user = await ask(ctx, ctx.opts.user, 'Utilisateur SAP :', '--user')
  const system = buildSystem(name, { url, client, user, passwordEnv: ctx.opts.passwordEnv })
  await saveSystem(ctx.writer, name, system)
  ctx.out.title(`cdx connect add ${name}`)
  ctx.writer.printSummary()
  ctx.out.success(`${name} → ${system.url}${system.client ? ` (mandant ${system.client})` : ''}`)
  ctx.out.info(
    `Mot de passe : définis la variable ${system.passwordEnv} (jamais écrit sur disque).`
  )
}

async function runConnectList(ctx) {
  const systems = await readSystems(ctx.writer)
  ctx.out.title('cdx connect list')
  if (Object.keys(systems).length === 0) return ctx.out.info('Aucun système enregistré.')
  for (const [name, s] of Object.entries(systems)) {
    const client = s.client ? `  mandant ${s.client}` : ''
    ctx.out.info(
      `  ${name}  ${s.url}${client}  utilisateur ${s.user}  mot de passe : $${s.passwordEnv}`
    )
  }
}

async function chooseSystem(ctx, rawName) {
  const systems = await readSystems(ctx.writer)
  const names = Object.keys(systems)
  if (names.length === 0) {
    throw new CliError('Aucun système SAP : lance d’abord "cdx connect add <SYSTEME> --url …".')
  }
  let name = names[0]
  if (rawName) name = assertSystemName(rawName)
  else if (names.length > 1) {
    name = await ctx.prompter.select(
      'Système SAP :',
      names.map((n) => ({ name: n, value: n }))
    )
  }
  if (!systems[name]) throw new CliError(`Système ${name} absent de ${SYSTEMS_FILE}.`)
  return { name, system: systems[name] }
}

/** Mot de passe : variable d'environnement, sinon saisie masquée (jamais conservé). */
async function resolvePassword(ctx, system) {
  const fromEnv = process.env[system.passwordEnv]
  if (fromEnv) return fromEnv
  if (!ctx.prompter.interactive) {
    throw new CliError(`Mot de passe introuvable : définis la variable ${system.passwordEnv}.`)
  }
  return ctx.prompter.password(`Mot de passe de ${system.user} :`)
}

const matches = (svc, typed) =>
  `${svc.id} ${svc.description}`.toLowerCase().includes(typed.trim().toLowerCase())

const toChoice = (s) => ({ name: `${s.id}  [${s.version}]  ${s.description}`, value: s.key })
const MAX_LISTED = 15

async function pickService(ctx, label, services) {
  const key = await ctx.prompter.autocomplete(
    `${label} (${services.length}, tape pour filtrer) :`,
    async (typed) => services.filter((s) => matches(s, typed)).map(toChoice)
  )
  return services.find((s) => s.key === key)
}

/** --service : nom technique exact, sinon recherche (nom ou description) ; un seul résultat suffit. */
async function findService(ctx, name, services, wanted) {
  const exact = services.find(
    (s) => s.id.toLowerCase() === wanted.toLowerCase() || s.key === wanted
  )
  if (exact) return exact
  const found = services.filter((s) => matches(s, wanted))
  if (found.length === 0) {
    throw new CliError(
      `Aucun service ne contient "${wanted}" dans les catalogues de ${name} (${services.length} services).`
    )
  }
  if (found.length === 1) {
    ctx.out.info(`  "${wanted}" → ${found[0].id}`)
    return found[0]
  }
  if (ctx.prompter.interactive) return pickService(ctx, `Services contenant "${wanted}"`, found)
  const listed = found
    .slice(0, MAX_LISTED)
    .map((s) => `  ${s.id}  [${s.version}]  ${s.description}`)
  const more = found.length > MAX_LISTED ? `\n  … et ${found.length - MAX_LISTED} autres` : ''
  throw new CliError(
    `"${wanted}" correspond à ${found.length} services : précise le nom technique.\n${listed.join('\n')}${more}`
  )
}

/** Service : --service (nom exact ou recherche), sinon liste filtrable au fil de la frappe. */
async function chooseService(ctx, name, services) {
  if (ctx.opts.service) return findService(ctx, name, services, ctx.opts.service)
  return pickService(ctx, `Service OData de ${name}`, services)
}

function importArgs(file, format) {
  if (format !== undefined && !IMPORT_FORMATS.has(format)) {
    throw new CliError(`--as invalide : "${format}" (cds | csn | json).`)
  }
  return ['import', file, ...(format ? ['--as', format] : [])]
}

/** `cds import` sur l'EDMX téléchargé (fichier temporaire, nommé d'après le service). */
function runImport(ctx, svc, edmx) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdx-connect-'))
  try {
    const file = path.join(dir, `${svc.id}.edmx`)
    fs.writeFileSync(file, edmx, 'utf8')
    const result = runCds(ctx.root, importArgs(file, ctx.opts.as))
    if (!result.ok) {
      throw new CliError(`cds import a échoué :\n${(result.stderr || result.stdout).trim()}`)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** URL et utilisateur (jamais le mot de passe) dans cds.requires.<service>, profil development. */
async function addCredentials(ctx, svc, system) {
  const pkg = JSON.parse(await ctx.writer.read('package.json'))
  const entry = pkg.cds?.requires?.[svc.id]
  if (!entry) {
    ctx.out.warn(`cds.requires.${svc.id} introuvable : configure l’URL à la main.`)
    return null
  }
  const credentials = {
    url: `${system.url}${svc.path}`,
    authentication: 'BasicAuthentication',
    username: system.user
  }
  entry[DEV_PROFILE] = { ...entry[DEV_PROFILE], credentials }
  await ctx.writer.write('package.json', JSON.stringify(pkg, null, 2), { mode: 'edit' })
  return entry
}

/** Service CAP qui appelle le service importé, sauf --no-consumer ou modèle introuvable. */
async function addConsumer(ctx, svc, entry) {
  if (ctx.opts.consumer === false || typeof entry?.model !== 'string') return null
  const consumer = await generateConsumer(ctx, svc.id, entry.model)
  const mode = consumer.crud.length > 0 ? `lecture + ${consumer.crud.join(', ')}` : 'lecture seule'
  ctx.out.info(
    `  ${consumer.serviceName} (${consumer.cdsFile}) : ${consumer.entities.join(', ')}, ${mode}`
  )
  ctx.out.info(`  repositories branchés sur cds.connect.to('${svc.id}') dans le container généré`)
  return consumer
}

/**
 * `cdx connect import [SYSTEME]` : liste les services OData (catalogues V2 et V4), fait choisir
 * le service, télécharge son $metadata puis lance `cds import`.
 */
async function runConnectImport(ctx, rawName) {
  assertCapProject(ctx.root)
  const { name, system } = await chooseSystem(ctx, rawName)
  const versions = VERSIONS[ctx.opts.version ?? 'all']
  if (!versions) throw new CliError(`--version invalide : "${ctx.opts.version}" (v2 | v4 | all).`)
  const password = await resolvePassword(ctx, system)
  const warn = (message) => ctx.out.warn(message)
  const services = await listServices(name, system, password, { versions, warn })
  if (services.length === 0) throw new CliError(`Aucun service OData publié sur ${name}.`)
  const svc = await chooseService(ctx, name, services)
  ctx.out.title(`cdx connect import ${name}`)
  ctx.out.info(`  ${svc.id} [${svc.version}] ${svc.description}`)
  ctx.out.info(`  cds ${importArgs(`${svc.id}.edmx`, ctx.opts.as).join(' ')}`)
  if (ctx.writer.dryRun) return ctx.out.warn('Mode --dry-run : ni téléchargement ni cds import.')
  runImport(ctx, svc, await fetchMetadata(name, system, password, svc))
  const entry = await addCredentials(ctx, svc, system)
  const consumer = await addConsumer(ctx, svc, entry)
  ctx.writer.printSummary()
  ctx.out.success(`${svc.id} importé dans srv/external/ et déclaré dans cds.requires.${svc.id}.`)
  ctx.out.info(`Mot de passe lu dans ${system.passwordEnv}, jamais écrit. Au runtime, fournis-le`)
  ctx.out.info(
    'sans fichier : variable d’environnement (CDS_CONFIG) ou destination BTP (cds bind).'
  )
  return consumer ? { ...svc, consumer } : svc
}

module.exports = { runConnectAdd, runConnectList, runConnectImport }
