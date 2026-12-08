const http = require('node:http')
const https = require('node:https')
const { trustSystemCertificates } = require('../connect/trustStore')
const { resolveTarget, RouteError } = require('./routes')

/** Proxy OData de dev : ajoute Basic auth + sap-client, TLS vérifié, écoute en local seulement. */
const HOST = '127.0.0.1'
const UPSTREAM_TIMEOUT_MS = 60000
const BAD_GATEWAY = 502
const GATEWAY_TIMEOUT = 504
/** En-têtes propres à une connexion (RFC 9110 §7.6.1) ou réservés au proxy : jamais relayés. */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'authorization'
])

const basicAuth = (user, password) =>
  `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`

function sendError(res, status, message) {
  if (res.headersSent) return res.destroy()
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ error: { code: String(status), message } }))
}

function forwardHeaders(headers, system, password, target) {
  const kept = Object.entries(headers).filter(([name]) => !HOP_BY_HOP.has(name.toLowerCase()))
  return {
    ...Object.fromEntries(kept),
    host: target.host,
    authorization: basicAuth(system.user, password)
  }
}

/** Cookies SAP (session, CSRF) rendus utilisables sur http://127.0.0.1 : sans Domain ni Secure. */
const localCookie = (cookie) =>
  cookie
    .split(';')
    .filter((part) => !/^\s*(domain|secure)\b/i.test(part))
    .join(';')

function responseHeaders(headers) {
  const cookies = headers['set-cookie']
  return cookies ? { ...headers, 'set-cookie': cookies.map(localCookie) } : headers
}

/** Journal sans données métier : ni requête ($filter…) ni valeurs de clé (Orders('…')). */
const safePath = (target) => target.pathname.replace(/\([^)]*\)/g, '(…)')

function forward(req, res, { name, system, target }, password, log) {
  const started = Date.now()
  const client = target.protocol === 'https:' ? https : http
  const upstream = client.request(target, {
    method: req.method,
    headers: forwardHeaders(req.headers, system, password, target),
    timeout: UPSTREAM_TIMEOUT_MS
  })
  upstream.on('response', (answer) => {
    res.writeHead(answer.statusCode, responseHeaders(answer.headers))
    answer.pipe(res)
    log(
      `${req.method} ${name}${safePath(target)} → ${answer.statusCode} (${Date.now() - started} ms)`
    )
  })
  upstream.on('timeout', () => upstream.destroy(new RouteError(GATEWAY_TIMEOUT, 'Délai dépassé.')))
  upstream.on('error', (error) => {
    const status = error instanceof RouteError ? error.status : BAD_GATEWAY
    log(`${req.method} ${name}${safePath(target)} → ${status} ${error.message}`)
    sendError(res, status, `${name} injoignable : ${error.message}`)
  })
  req.pipe(upstream)
}

/**
 * `getSystems()` est relu à chaque requête : un système ajouté pendant l'exécution est routé
 * aussitôt. `getPassword(name, system)` renvoie le mot de passe gardé en mémoire (jamais écrit).
 */
function createProxy({ getSystems, getPassword, log }) {
  trustSystemCertificates()
  return http.createServer((req, res) => {
    let route
    try {
      route = resolveTarget(getSystems(), req.url)
    } catch (error) {
      if (!(error instanceof RouteError)) throw error
      return sendError(res, error.status, error.message)
    }
    const password = getPassword(route.name, route.system)
    if (!password) {
      return sendError(
        res,
        BAD_GATEWAY,
        `Mot de passe de ${route.name} absent : définis ${route.system.passwordEnv}.`
      )
    }
    forward(req, res, route, password, log)
  })
}

/** Démarre le proxy sur 127.0.0.1:<port> (0 = port libre) ; rejette si le port est pris. */
function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, HOST, () => {
      server.off('error', reject)
      resolve(`http://${HOST}:${server.address().port}`)
    })
  })
}

module.exports = { createProxy, listen }
