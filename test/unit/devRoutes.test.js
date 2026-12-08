const { buildBindings, cdsOverrides, resolveTarget } = require('../../src/dev/routes')
const { cdsConfig } = require('../../src/commands/dev')

const SYSTEMS = {
  S4D: { url: 'https://s4d.example.com:44300', user: 'DEV', client: '100', passwordEnv: 'P1' },
  S4Q: { url: 'https://s4q.example.com', user: 'QAS', passwordEnv: 'P2' }
}
const PROXY = 'http://127.0.0.1:4005'

describe('routes du proxy de dev', () => {
  test('rattache chaque service importé à son système et pointe sur le proxy', () => {
    const requires = {
      ZSALES_SRV: {
        kind: 'odata-v2',
        '[development]': {
          credentials: { url: 'https://s4d.example.com:44300/sap/opu/odata/sap/ZSALES_SRV' }
        }
      },
      ZTRAVEL: { credentials: { url: 'https://s4q.example.com/sap/opu/odata4/sap/ztravel' } },
      OTHER: { credentials: { url: 'https://ailleurs.example.com/x' } },
      db: { kind: 'sqlite' }
    }
    const bindings = buildBindings(SYSTEMS, requires, PROXY)
    expect(bindings).toEqual([
      { service: 'ZSALES_SRV', system: 'S4D', url: `${PROXY}/S4D/sap/opu/odata/sap/ZSALES_SRV` },
      { service: 'ZTRAVEL', system: 'S4Q', url: `${PROXY}/S4Q/sap/opu/odata4/sap/ztravel` }
    ])
    expect(cdsOverrides(bindings).requires.ZSALES_SRV).toEqual({
      credentials: {
        url: `${PROXY}/S4D/sap/opu/odata/sap/ZSALES_SRV`,
        authentication: 'NoAuthentication'
      }
    })
  })

  test('ne confond pas un hôte qui partage un préfixe textuel', () => {
    const requires = { X: { credentials: { url: 'https://s4q.example.com.evil/sap/opu/odata/x' } } }
    expect(buildBindings(SYSTEMS, requires, PROXY)).toEqual([])
  })

  test('impose le mandant du système et garde la requête OData', () => {
    const { target } = resolveTarget(
      SYSTEMS,
      '/S4D/sap/opu/odata/sap/ZSALES_SRV/Orders?$top=5&sap-client=999'
    )
    expect(target.origin).toBe('https://s4d.example.com:44300')
    expect(target.pathname).toBe('/sap/opu/odata/sap/ZSALES_SRV/Orders')
    expect(target.searchParams.get('$top')).toBe('5')
    expect(target.searchParams.get('sap-client')).toBe('100')
  })

  test.each([
    ['/S4D/sap/bc/adt/discovery', 403],
    ['/S4X/sap/opu/odata/sap/X', 404],
    ['/sap/opu/odata/sap/X', 404],
    ['/S4D/sap/opu/odata/..%2F..%2F..%2Fbc/adt', 400],
    ['/S4D/sap/opu/odata/%2e%2e/%2e%2e/bc/adt', 403],
    ['/S4D/sap/opu/odata/%E0%A4%A', 400]
  ])('refuse %s (%i)', (url, status) => {
    expect(() => resolveTarget(SYSTEMS, url)).toThrow(expect.objectContaining({ status }))
  })

  test('CDS_CONFIG existant conservé, surcharges par-dessus', () => {
    const merged = JSON.parse(
      cdsConfig(
        { requires: { A: { credentials: { url: 'u' } } } },
        JSON.stringify({ requires: { db: { kind: 'sqlite' }, A: { kind: 'odata' } } })
      )
    )
    expect(merged.requires).toEqual({
      db: { kind: 'sqlite' },
      A: { kind: 'odata', credentials: { url: 'u' } }
    })
    expect(() => cdsConfig({}, '{oops')).toThrow('CDS_CONFIG')
  })
})
