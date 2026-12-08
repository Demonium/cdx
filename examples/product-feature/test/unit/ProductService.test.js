const ProductService = require('../../src/services/ProductService')
const BusinessError = require('../../src/errors/BusinessError')

class FakeProductRepository {
  constructor(rows = []) {
    this.rows = new Map(rows.map((row) => [row.ID, { ...row }]))
  }

  async findById(id) {
    return this.rows.get(id)
  }

  async findAll() {
    return [...this.rows.values()]
  }

  async update(id, data) {
    Object.assign(this.rows.get(id), data)
  }
}

describe('ProductService', () => {
  const row = {
    ID: '11111111-1111-1111-1111-111111111111',
    code: 'code-1',
    name: 'name-1',
    description: 'description-1',
    price: 1,
    stock: 5,
    active: true
  }
  const key = '11111111-1111-1111-1111-111111111111'

  function build() {
    const repository = new FakeProductRepository([row])
    return { repository, service: new ProductService(repository) }
  }

  it('exige un repository', () => {
    expect(() => new ProductService()).toThrow(TypeError)
  })

  it('retourne l’objet métier correspondant à la clé', async () => {
    const { service } = build()

    const item = await service.getProduct(key)

    expect(item.ID).toBe(key)
  })

  it('rejette avec une erreur métier 404 si l’objet est introuvable', async () => {
    const { service } = build()

    await expect(service.getProduct('absent')).rejects.toMatchObject({
      statusCode: 404
    })
    await expect(service.getProduct('absent')).rejects.toBeInstanceOf(BusinessError)
  })

  it('liste les objets métier', async () => {
    const { service } = build()

    const items = await service.listProducts()

    expect(items).toHaveLength(1)
  })

  it('décrémente et persiste le stock', async () => {
    const { repository, service } = build()

    await service.decreaseStock(key, 2)

    expect(repository.rows.get(key).stock).toBe(3)
  })

  it('incrémente et persiste le stock', async () => {
    const { repository, service } = build()

    await service.increaseStock(key, 2)

    expect(repository.rows.get(key).stock).toBe(7)
  })
})
