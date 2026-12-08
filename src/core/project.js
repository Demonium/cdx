const fs = require('node:fs')
const path = require('node:path')
const { CliError } = require('./errors')

const CAP_MARKERS = ['package.json', 'db', 'srv']

const missingMarkers = (root) =>
  CAP_MARKERS.filter((entry) => !fs.existsSync(path.join(root, entry)))

/** Racine d'un projet CAP : package.json, db/ et srv/ présents. */
const isCapProject = (root) => missingMarkers(root).length === 0

function assertCapProject(root) {
  const missing = missingMarkers(root)
  if (missing.length > 0) {
    throw new CliError(
      `Ce dossier n’est pas la racine d’un projet CAP (manque : ${missing.join(', ')}).`
    )
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback
    throw new CliError(`Lecture JSON impossible (${file}) : ${error.message}`)
  }
}

module.exports = { assertCapProject, isCapProject, readJson }
