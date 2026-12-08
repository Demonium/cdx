const cds = require('@sap/cds')
const BusinessError = require('../errors/BusinessError')

const INTERNAL_ERROR = 500

/** Traduit les erreurs métier en rejets CAP, sans fuite de détails techniques en production. */
class CapErrorAdapter {
  static reject(request, error) {
    if (error instanceof BusinessError) {
      return request.reject({
        status: error.statusCode,
        code: String(error.statusCode),
        message: error.message,
        target: error.target
      })
    }

    cds.log('cdx').error(error)
    const message = process.env.NODE_ENV === 'production' ? 'Erreur interne' : error.message
    return request.reject({ status: INTERNAL_ERROR, code: String(INTERNAL_ERROR), message })
  }

  /** Clé de l’instance ciblée par une action liée (bound action). */
  static keyOf(request) {
    const [key] = request.params
    return key !== null && typeof key === 'object' ? Object.values(key)[0] : key
  }
}

module.exports = CapErrorAdapter
