const tls = require('node:tls')

let applied = false

/**
 * Ajoute le magasin de certificats de l'OS (Windows, macOS Keychain, /etc/ssl) aux CA de Node,
 * pour qu'un CA d'entreprise installé sur le poste soit reconnu sans `--use-system-ca`.
 * La vérification TLS reste active : on élargit les racines de confiance, on ne la contourne pas.
 * Retourne false si le runtime ne fournit pas l'API (Node < 22.19 / 24.5) : il faut alors
 * NODE_EXTRA_CA_CERTS.
 */
function trustSystemCertificates(api = tls) {
  if (applied) return true
  if (
    typeof api.setDefaultCACertificates !== 'function' ||
    typeof api.getCACertificates !== 'function'
  )
    return false
  const merged = new Set([...api.getCACertificates('default'), ...api.getCACertificates('system')])
  api.setDefaultCACertificates([...merged])
  applied = api === tls
  return true
}

module.exports = { trustSystemCertificates }
