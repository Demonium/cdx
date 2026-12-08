const cds = require('@sap/cds')
const { GET, POST, axios } = cds.test(__dirname)
axios.defaults.validateStatus = () => true
const A = 'auth' in axios.defaults ? undefined : undefined
beforeAll(() => {})
describe('runtime', () => {
  const base = '/catalog/Products'
  const pen = '11111111-1111-1111-1111-111111111111'
  const old = '22222222-2222-2222-2222-222222222222'
  const auth = { auth: { username: 'alice' } }
  it('decrease ok', async () => {
    const r = await POST(`${base}(${pen})/CatalogService.decreaseStock`, { quantity: 2 }, auth)
    expect(r.status).toBe(200); expect(r.data.stock).toBe(3)
    const g = await GET(`${base}(${pen})`, auth); expect(g.data.stock).toBe(3)
  })
  it('stock insuffisant -> 409', async () => {
    const r = await POST(`${base}(${pen})/CatalogService.decreaseStock`, { quantity: 99 }, auth)
    expect(r.status).toBe(409); expect(r.data.error.message).toBe('Stock insuffisant')
  })
  it('inactif -> 400', async () => {
    const r = await POST(`${base}(${old})/CatalogService.decreaseStock`, { quantity: 1 }, auth)
    expect(r.status).toBe(400)
  })
  it('increase ok', async () => {
    const r = await POST(`${base}(${pen})/CatalogService.increaseStock`, { quantity: 4 }, auth)
    expect(r.status).toBe(200); expect(r.data.stock).toBe(7)
  })
})
