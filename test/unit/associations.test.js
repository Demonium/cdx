const { normalizeEntity } = require('../../src/cds/normalize')
const { buildMeta } = require('../../src/gen/entityMeta')

/** Mini-CSN : navigations OData importées (keys: []), association managée et non managée. */
const CSN = {
  definitions: {
    'S.Travel': {
      kind: 'entity',
      elements: {
        TravelID: { key: true, type: 'cds.String' },
        to_Booking: {
          type: 'cds.Composition',
          target: 'S.Booking',
          cardinality: { max: '*' },
          keys: []
        },
        to_Status: { type: 'cds.Association', target: 'S.Status', keys: [] },
        agency: { type: 'cds.Association', target: 'S.Status', keys: [{ ref: ['Code'] }] },
        owner: {
          type: 'cds.Association',
          target: 'S.Status',
          on: [{ ref: ['owner', 'Code'] }, '=', { ref: ['OwnerCode'] }]
        },
        managed: { type: 'cds.Association', target: 'S.Status' },
        total: { type: 'cds.Association', target: 'S.Status', keys: [] }
      }
    },
    'S.Booking': { kind: 'entity', elements: { BookingID: { key: true, type: 'cds.String' } } },
    'S.Status': { kind: 'entity', elements: { Code: { key: true, type: 'cds.String' } } }
  }
}

describe('associations d’un service OData importé', () => {
  const normalized = normalizeEntity(CSN, 'S.Travel')
  const names = normalized.fields.map((field) => field.name)

  test('aucune clé étrangère inventée pour keys: [] ni pour une condition on', () => {
    expect(names).not.toContain('to_Status_Code')
    expect(names).not.toContain('owner_Code')
    expect(names).not.toContain('total_Code')
  })

  test('clés étrangères conservées pour une association managée (keys explicites ou non)', () => {
    expect(names).toContain('agency_Code')
    expect(names).toContain('managed_Code')
  })

  test('une méthode de navigation par association, nommée sans le préfixe to_', () => {
    const navs = buildMeta(normalized).associations.map((a) => [a.name, a.nav, a.many])
    expect(navs).toEqual([
      ['to_Booking', 'Booking', true],
      ['to_Status', 'Status', false],
      ['agency', 'Agency', false],
      ['owner', 'Owner', false],
      ['managed', 'Managed', false],
      ['total', 'Total', false]
    ])
    const booking = buildMeta(normalized).associations[0]
    expect(booking).toMatchObject({ target: 'S.Booking', targetClass: 'Booking' })
  })
})
