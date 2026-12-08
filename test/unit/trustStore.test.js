const { trustSystemCertificates } = require('../../src/connect/trustStore')

const fakeTls = (stores) => {
  const api = {
    installed: null,
    getCACertificates: (type) => stores[type],
    setDefaultCACertificates: (certs) => {
      api.installed = certs
    }
  }
  return api
}

describe('magasin de certificats système', () => {
  it('fusionne CA par défaut et CA système sans doublon', () => {
    const api = fakeTls({ default: ['A', 'B'], system: ['B', 'CORP'] })
    expect(trustSystemCertificates(api)).toBe(true)
    expect(api.installed).toEqual(['A', 'B', 'CORP'])
  })

  it('signale un runtime sans API (repli NODE_EXTRA_CA_CERTS)', () => {
    expect(trustSystemCertificates({})).toBe(false)
  })
})
